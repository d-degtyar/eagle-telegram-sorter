// Runs the plugin in Electron, which Eagle plugins run on, against stand-ins
// for Eagle, Karakeep and a folder. Not part of the plugin package.
//   npm i --no-save electron playwright && node test/e2e.js [folder for screenshots]
// On a machine without a display, start it with xvfb-run -a.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const shots = process.argv[2];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sorter-'));
const home = path.join(temp, 'home');
const vault = path.join(temp, 'Vault');
const watched = path.join(temp, 'OrcaBox');
for (const folder of [home, vault, watched]) fs.mkdirSync(folder);
const settingsFile = path.join(home, '.eagle-telegram-sorter.json');
const stateOf = folder => JSON.parse(fs.readFileSync(path.join(folder, 'telegram-sorter-state.json'), 'utf8'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function makeExport(name, json, withMedia = true) {
  const folder = path.join(temp, name);
  fs.mkdirSync(folder);
  if (withMedia) fs.cpSync(path.join(__dirname, 'sample-media'), folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'result.json'), typeof json === 'string' ? json : JSON.stringify(json));
  return folder;
}
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-export.json'), 'utf8'));

const calls = [];
const mock = { failPath: '', failUrl: '', folders: [], delay: 0 };
function serve(port, handler) {
  return new Promise(resolve => {
    const server = http.createServer((request, response) => {
      const chunks = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', async () => {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
        calls.push({ url: request.url, body });
        if (mock.delay && body) await sleep(mock.delay);
        const [status, json] = handler(request.url, body);
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(json));
      });
    }).listen(port, '127.0.0.1', () => resolve(server));
  });
}
const sent = url => calls.filter(call => call.url === url);

async function open(env = {}) {
  const app = await _electron.launch({
    executablePath: process.env.ELECTRON || require('electron'),
    args: ['--no-sandbox', path.join(__dirname, 'e2e-window.js')],
    env: { ...process.env, HOME: home, USERPROFILE: home, ...env }
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.waitForLoadState();
  await sleep(300);
  return { app, page, errors };
}
const pick = (page, folder) => page.evaluate(value => { window.nextFolder = value; }, folder);
const resize = (app, width, height) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
const overflow = page => page.evaluate(() => {
  const root = document.documentElement;
  const clipped = [...document.querySelectorAll('#actions button, #bar button, #bar .tabs, .card')].filter(node => {
    const box = node.getBoundingClientRect();
    return box.width && (box.right > innerWidth + 1 || box.left < -1);
  });
  const area = document.querySelector('#edit-text');
  return { page: root.scrollWidth > innerWidth, main: document.querySelector('#main').scrollWidth > document.querySelector('#main').clientWidth + 1, clipped: clipped.length, textCut: area.offsetParent !== null && area.scrollHeight > area.offsetHeight + 1 };
});
const fits = { page: false, main: false, clipped: 0, textCut: false };

(async () => {
  let nextId = 1;
  const eagle = await serve(41595, (url, body) => {
    const ok = data => [200, { status: 'success', data }];
    if (url === '/api/folder/list') return ok(mock.folders);
    if (url === '/api/folder/create') { const folder = { id: `F${nextId++}`, name: body.folderName, children: [] }; mock.folders.push(folder); return ok(folder); }
    if (url === '/api/item/addFromPath') return mock.failPath && body.path.includes(mock.failPath) ? [500, { status: 'error', message: 'Eagle is busy' }] : ok();
    return [404, {}];
  });
  const karakeep = await serve(43000, (url, body) => {
    if (url === '/api/v1/users/me') return [200, { name: 'demo' }];
    if (url === '/api/v1/bookmarks') return mock.failUrl && body.url === mock.failUrl ? [500, { message: 'Karakeep is busy' }] : [201, { id: `B${nextId++}` }];
    return [200, {}];
  });

  const first = makeExport('ChatExport_1', sample);
  const { app, page, errors } = await open();
  const status = () => page.textContent('#post-status');
  const settled = () => page.waitForFunction(() => !document.querySelector('.busy'));
  const key = async name => { await page.keyboard.press(name); await sleep(60); await settled(); };

  // Start screen
  await page.waitForSelector('#eagle-status[data-state="success"]');
  await resize(app, 1040, 760);
  assert.deepStrictEqual(await overflow(page), fits);
  if (shots) await page.screenshot({ path: path.join(shots, 'start.png') });

  // Open the parent folder: the export inside it is found
  await pick(page, temp);
  await page.click('#open-first');
  await page.waitForSelector('#card:not([hidden])');
  assert.match(await page.textContent('#toast'), /1 message without/);
  assert.strictEqual(await page.locator('#act-apps [data-send]').count(), 1, 'only Eagle until an app is chosen');

  // Settings: choose apps
  await page.click('#bar [data-open-settings]');
  for (const id of ['obsidian', 'karakeep', 'folder']) await page.check(`[data-enable=${id}]`);
  await pick(page, vault); await page.click('[data-pick=obsidian]');
  await pick(page, watched); await page.click('[data-pick=folder]');
  await page.fill('#kk-url', 'http://127.0.0.1:43000');
  await page.fill('#kk-key', 'demo-key');
  await page.click('[data-test=karakeep]');
  await page.waitForSelector('#settings-status[data-state="success"]');
  await page.click('#settings .primary');
  assert.strictEqual(fs.statSync(settingsFile).mode & 0o077, process.platform === 'win32' ? fs.statSync(settingsFile).mode & 0o077 : 0, 'API keys are private');
  assert.strictEqual(await page.locator('#act-apps [data-send]').count(), 4);

  // One of two files fails: only that one is sent on the second try
  mock.failPath = 'clip.mp4';
  await key('e');
  assert.match(await status(), /only 1 saved/);
  mock.failPath = '';
  await key('e');
  assert.match(await status(), /✓ Eagle · 2/);
  assert.deepStrictEqual(sent('/api/item/addFromPath').map(call => path.basename(call.body.path)), ['photo_1.jpg', 'clip.mp4', 'clip.mp4']);
  assert.strictEqual(mock.folders.length, 1);
  await key('e');
  assert.strictEqual(sent('/api/item/addFromPath').length, 3, 'never sent twice by accident');

  // Obsidian and a folder
  await key('o');
  await key('f');
  const notes = path.join(vault, 'Telegram', 'Sample channel');
  const note = fs.readFileSync(path.join(notes, '2025-03-01 Logo animation (2).md'), 'utf8');
  assert.match(note, /!\[\[2025-03-01 Logo animation \(2\) 01\.jpg\]\]/);
  assert.strictEqual(fs.readdirSync(path.join(notes, 'attachments')).length, 2);
  assert.strictEqual(fs.readdirSync(path.join(watched, 'Sample channel')).length, 3);

  // "Send again" is deliberate and never overwrites an edited note
  await page.click('[data-again=obsidian]');
  await key('o');
  assert.strictEqual(fs.readdirSync(notes).filter(name => name.endsWith('.md')).length, 2);

  // Links: the second one fails, then only it is repeated
  await key('Space');
  mock.failUrl = 'https://example.org/other';
  await key('k');
  mock.failUrl = '';
  await key('k');
  assert.deepStrictEqual(sent('/api/v1/bookmarks').map(call => call.body.url), ['https://example.com/article', 'https://example.org/other', 'https://example.org/other']);
  await key('e');
  assert.strictEqual(await page.evaluate(() => window.bookmarks.length), 2, 'links become Eagle bookmarks');

  // An edit typed just before another export opens is kept
  await page.fill('#edit-title', 'Edited at the last moment');
  const second = makeExport('ChatExport_2', { ...sample, messages: [...sample.messages, { id: 9, type: 'message', date: '2025-04-01T10:00:00', date_unixtime: '1743494400', from_id: 'c', text: 'New post' }] });
  await pick(page, second);
  await page.click('#open-export');
  await page.waitForFunction(() => /carried over/.test(document.querySelector('#toast').textContent));
  assert.strictEqual(stateOf(first).posts['1234567890:4'].edits.title, 'Edited at the last moment');
  assert.strictEqual(await page.textContent('#count-todo'), '1', 'a newer export of the channel continues');

  // A deleted Eagle folder is created again
  mock.folders = [];
  await page.click('[data-view=all]');
  await key('ArrowLeft');
  await page.click('[data-again=eagle]');
  await key('e');
  assert.strictEqual(mock.folders.length, 1);

  // Holding Del trashes one post, not a row of them
  await page.click('[data-view=todo]');
  for (let i = 0; i < 5; i++) await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  assert.strictEqual(await page.textContent('#count-trash'), '1');
  assert.ok(await page.isVisible('#done'));
  await page.click('[data-view=trash]');
  assert.strictEqual(await page.locator('.trash .item').count(), 1);

  // Large channel with hard posts
  const message = (id, more) => ({ id, type: 'message', date: '2025-01-01T00:10:00', date_unixtime: String(1735682000 + id * 60), from_id: 'c', text: '', ...more });
  const album = Array.from({ length: 10 }, (_, i) => message(i + 1, { date_unixtime: '1735682400', photo: 'photos/photo_1.jpg', text: i ? '' : 'Довгий текст поста без змісту. '.repeat(140) + 'x'.repeat(400) }));
  const links = Array.from({ length: 40 }, (_, i) => ({ type: 'link', text: `https://example.com/${'long-'.repeat(30)}${i}` }));
  const big = makeExport('Big', { name: 'A very long channel name '.repeat(6), type: 'private_channel', id: 77, messages: [...album, message(20, { text: links, text_entities: [{ type: 'plain', text: 'Many links ' }, ...links, ...Array.from({ length: 30 }, (_, i) => ({ type: 'hashtag', text: `#tag${i}` }))] }), message(21, { photo: 'photos/gone.jpg', text: 'Lost' }), ...Array.from({ length: 30000 }, (_, i) => message(100 + i, { text: `Post ${i}` }))] });
  await pick(page, big);
  let clock = Date.now();
  await page.click('#open-export');
  await page.waitForFunction(() => document.querySelector('#count-all').textContent === '30003');
  console.log(`opened 30,003 posts in ${Date.now() - clock} ms`);
  for (const [width, height] of [[720, 560], [1040, 760], [1600, 1000], [2560, 1300]]) {
    await resize(app, width, height);
    await sleep(250);
    assert.deepStrictEqual(await overflow(page), fits, `album at ${width}`);
    if (shots) await page.screenshot({ path: path.join(shots, `album-${width}.png`) });
  }
  await page.evaluate(() => { document.querySelector('#main').scrollTop = 900; });
  await key('Space');
  assert.strictEqual(await page.evaluate(() => document.querySelector('#main').scrollTop), 0, 'the next post starts at its top');
  for (const width of [720, 1040]) {
    await resize(app, width, 640);
    await sleep(250);
    assert.deepStrictEqual(await overflow(page), fits, `links at ${width}`);
    if (shots) await page.screenshot({ path: path.join(shots, `links-${width}.png`) });
  }
  await key('Space');
  assert.match(await page.textContent('#post-media'), /missing from the export folder/);
  await key('e');
  assert.match(await page.textContent('#toast'), /missing from the export folder/);
  clock = Date.now();
  for (let i = 0; i < 20; i++) await page.keyboard.press('Space');
  console.log(`20 × Next in 30,003 posts: ${Date.now() - clock} ms`);

  // Sorting on while the previous post is still being sent
  mock.delay = 250;
  const before = sent('/api/v1/bookmarks').length;
  await page.keyboard.press('k'); await page.keyboard.press('Space');
  await page.keyboard.press('k'); await page.keyboard.press('Space');
  await page.click('#open-export');
  assert.match(await page.textContent('#toast'), /Still sending/);
  await page.waitForFunction(() => window.eval('sending.size') === 0);
  mock.delay = 0;
  assert.strictEqual(sent('/api/v1/bookmarks').length, before + 2);
  assert.strictEqual(Object.values(stateOf(big).posts).filter(entry => entry.karakeep).length, 2);

  // Unreadable progress is set aside, not overwritten; a broken export says so
  const broken = makeExport('Broken', sample);
  fs.writeFileSync(path.join(broken, 'telegram-sorter-state.json'), '{"posts":');
  await pick(page, broken);
  await page.click('#open-export');
  await page.waitForFunction(() => /set aside/.test(document.querySelector('#toast').textContent));
  assert.ok(fs.readdirSync(broken).some(name => name.includes('.broken-')));
  await pick(page, makeExport('Cut', '{"messages": [', false));
  await page.click('#open-export');
  await page.waitForFunction(() => /damaged or incomplete/.test(document.querySelector('#toast').textContent));

  // Eagle closed
  await new Promise(resolve => { eagle.closeAllConnections(); eagle.close(resolve); });
  await key('e');
  assert.match(await page.textContent('#toast'), /Keep Eagle open/);

  assert.deepStrictEqual(errors, []);
  await app.close();
  karakeep.closeAllConnections(); karakeep.close();
  fs.rmSync(temp, { recursive: true, force: true });
  console.log('ok — end to end');
})().catch(error => { console.error(error); process.exit(1); });
