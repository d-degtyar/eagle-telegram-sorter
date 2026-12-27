// Renders the store screenshots and the cover from the real plugin window, with
// the made-up posts of test/sample-export.json. Setup: see test/e2e.js.
//   node scripts/store-images.js
const { _electron, chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'store');

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  const demo = path.join(temp, 'export');
  fs.cpSync(path.join(ROOT, 'test', 'sample-media'), demo, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'test', 'sample-export.json'), path.join(demo, 'result.json'));
  const eagle = http.createServer((request, response) => response.end(JSON.stringify({ status: 'success', data: request.url.includes('create') ? { id: 'F' } : [] }))).listen(41595, '127.0.0.1');

  async function shoot(theme, first, steps) {
    const home = fs.mkdtempSync(path.join(temp, 'home-'));
    fs.writeFileSync(path.join(home, '.eagle-telegram-sorter.json'), JSON.stringify(first ? {} : {
      lastExport: demo, apps: { obsidian: true, notion: true, karakeep: true, folder: true },
      obsidian: { folder: '/Users/demo/Obsidian' }, folder: { folder: '/Users/demo/OrcaBox' },
      notion: { token: 'demo', page: 'https://www.notion.so/Reading-list' }, url: 'http://192.168.1.10:3000', apiKey: 'demo'
    }));
    fs.rmSync(path.join(demo, 'telegram-sorter-state.json'), { force: true });
    const app = await _electron.launch({
      executablePath: process.env.ELECTRON || require('electron'),
      args: ['--no-sandbox', '--force-device-scale-factor=2', path.join(ROOT, 'test', 'e2e-window.js')],
      env: { ...process.env, HOME: home, USERPROFILE: home, EAGLE_THEME: theme }
    });
    const page = await app.firstWindow();
    await page.waitForLoadState();
    await page.addStyleTag({ content: '.toast { display: none } * { caret-color: transparent }' });
    await page.waitForTimeout(900);
    await steps(page, name => page.screenshot({ path: path.join(OUT, name) }));
    await app.close();
  }
  await shoot('DARK', false, async (page, shot) => {
    await page.keyboard.press('e');
    await page.waitForSelector('[data-again=eagle]');
    await shot('1-sort-media-dark.png');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    await shot('2-links-and-notes-dark.png');
  });
  await shoot('LIGHT', false, async (page, shot) => {
    await page.waitForTimeout(300);
    await shot('3-sort-media-light.png');
    await page.click('#bar [data-open-settings]');
    await page.evaluate(() => { document.activeElement.blur(); document.querySelector('#settings').scrollTop = 0; });
    await shot('4-choose-apps.png');
  });
  await shoot('LIGHT', true, async (page, shot) => shot('5-start.png'));
  eagle.closeAllConnections(); eagle.close();

  const data = file => `data:image/png;base64,${fs.readFileSync(file, 'base64')}`;
  const browser = await chromium.launch();
  const cover = await browser.newPage({ viewport: { width: 1800, height: 1200 } });
  await cover.setContent(`<style>
    * { box-sizing: border-box } body { margin: 0; width: 1800px; height: 1200px; overflow: hidden; position: relative; color: #fff; font-family: Inter, sans-serif;
      background: radial-gradient(1100px 800px at 0 0, #3d1518, transparent 75%), #131418 }
    .copy { position: absolute; left: 110px; top: 270px; width: 640px }
    .copy img { width: 170px; margin-left: -15px } h1 { margin: 34px 0 26px; font-size: 76px; line-height: 1.06; letter-spacing: -3px }
    p { margin: 0; color: #c3c6cc; font-size: 33px; line-height: 1.42 }
    .chips { display: flex; flex-wrap: wrap; gap: 14px; margin: 40px 0 0 } .chips span { padding: 11px 24px; border-radius: 99px; background: #2a2c31; font-size: 27px }
    .window { position: absolute; left: 830px; top: 205px; width: 1080px; border-radius: 20px; box-shadow: 0 0 0 2px #3b4450, 0 50px 120px #000 }
  </style><div class="copy"><img src="${data(path.join(ROOT, 'logo.png'))}"><h1>Sort a Telegram channel into Eagle</h1>
  <p>Post by post, from<br>a Telegram Desktop export.</p>
  <div class="chips"><span>Eagle</span><span>Obsidian</span><span>Notion</span><span>Karakeep</span><span>Any folder</span></div></div>
  <img class="window" src="${data(path.join(OUT, '1-sort-media-dark.png'))}">`);
  await cover.waitForTimeout(300);
  await cover.screenshot({ path: path.join(OUT, 'cover-1800x1200.png') });
  await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
})().catch(error => { console.error(error); process.exit(1); });
