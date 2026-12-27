// Run with: node test/core.test.js
const assert = require('assert');
const core = require('../js/core.js');
const [chat] = core.readChats(require('./sample-export.json'));
const posts = core.buildPosts(chat);

assert.strictEqual(posts.length, 2, 'service and voice messages are skipped; the album is one post');
const [album, links] = posts;
assert.deepStrictEqual(album.ids, [2, 3], 'album messages are merged');
assert.deepStrictEqual(album.media.map(item => item.kind), ['image', 'video']);
assert.deepStrictEqual(album.hashtags, ['logo']);
assert.deepStrictEqual(links.links, ['https://example.com/article', 'https://example.org/other']);

const items = core.eagleItems(chat, album, relative => `/export/${relative}`);
assert.strictEqual(items.length, 2);
assert.strictEqual(items[0].name, 'Logo animation 01', 'hashtags are left out of titles');
assert.strictEqual(items[0].website, 'https://t.me/c/1234567890/2');
assert.deepStrictEqual(items[0].tags, ['telegram', 'Sample channel', 'logo']);

const edited = core.edited(chat, links, { tags: ['reading'], removedLinks: ['https://example.org/other'] });
const bookmarks = core.karakeepBookmarks(chat, edited);
assert.deepStrictEqual(bookmarks.map(bookmark => bookmark.body.url), ['https://example.com/article'], 'a switched-off link is not sent');
assert.deepStrictEqual(bookmarks[0].tags, ['reading']);
assert.ok(!('title' in bookmarks[0].body), 'link bookmarks keep the article title unless one was set');

console.log(`ok — ${posts.length} posts`);

// --- edge cases --------------------------------------------------------------
const at = (id, more = {}) => ({ id, type: 'message', date: '2025-03-01T00:30:00', date_unixtime: '1740781800', from_id: 'c', text: '', ...more });
const build = (messages, type = 'private_channel') => core.buildPosts({ id: 5, name: 'Test', type, messages });
const ids = messages => build(messages).map(post => post.ids);
const left = '(File not included. Change data exporting settings to download.)';

assert.deepStrictEqual(ids([at(1, { photo: left }), at(2, { photo: left })]), [[1, 2]], 'an album stays one post when its files were left out');
assert.strictEqual(build([at(1, { photo: left }), at(2, { photo: left })])[0].missing, 2);
assert.deepStrictEqual(ids([at(1, { photo: 'a.jpg', forwarded_from: 'A' }), at(2, { photo: 'b.jpg', forwarded_from: 'B' })]), [[1], [2]], 'posts forwarded together from different channels stay apart');
assert.deepStrictEqual(ids([at(1, { photo: 'a.jpg' }), at(2, { file: 'b.pdf' })]), [[1], [2]], 'photos and files are never one album');
assert.deepStrictEqual(ids([at(1, { photo: 'a.jpg' }), at(2, { file: 'v.ogg', media_type: 'voice_message' })]), [[1]], 'a voice message does not join an album');
assert.deepStrictEqual(ids(Array.from({ length: 14 }, (_, i) => at(i + 1, { photo: `${i}.jpg` }))).map(list => list.length), [10, 4], 'an album has at most 10 items');
assert.strictEqual(posts.skipped, 1, 'the voice message is counted');

const [night] = build([at(1, { text: 'Night' })]);
assert.strictEqual(core.formatDate(night), '2025-03-01', 'the date is the one shown in Telegram');
assert.strictEqual(core.postLink({ id: 5, type: 'personal_chat' }, night), '', 'personal chats have no post links');
assert.doesNotThrow(() => core.eagleItems({ name: 'x' }, core.buildPosts({ messages: [{ id: 1, type: 'message', photo: 'a.jpg', text: '' }] })[0], String));

assert.strictEqual(core.safeName('a/b:c*?"<>|#^[d]. '), 'a b c d');
assert.strictEqual(core.safeName('CON'), 'CON_');
const tricky = core.edited({ id: 5, name: 'Test' }, night, { title: 'Say "hi": yes', tags: ['motion design', '2024', '#x!'] });
const markdown = core.markdownNote({ id: 5, name: 'Test' }, tricky, [{ kind: 'image', name: 'a.jpg', link: 'a.jpg' }], { obsidian: true });
assert.match(markdown, /title: "Say \\"hi\\": yes"/);
assert.match(markdown, /tags:\n {2}- "motion-design"\n {2}- "_2024"\n {2}- "x"\n/);

const bookmarksInEagle = core.eagleBookmarks(chat, core.edited(chat, links));
assert.deepStrictEqual(bookmarksInEagle.map(item => item.name), ['example.com/article', 'example.org/other']);

// --- Notion, against a stand-in server ---------------------------------------
const http = require('http');
const net = require('../js/net.js');
const long = core.edited(chat, { ...links, text: '😀'.repeat(1500) + '\n' + 'слово '.repeat(2000), links: Array.from({ length: 200 }, (_, i) => `https://example.com/${i}`) });
const page = core.notionPage(chat, long, { parent: {}, tags: 'Tags' });
assert.ok(page.children.length <= 100, 'Notion takes 100 blocks');
const texts = page.children.filter(block => block.paragraph).map(block => block.paragraph.rich_text[0].text.content);
assert.ok(texts.every(text => text.length <= 2000 && !/[\uD800-\uDBFF]$/.test(text)), 'texts fit and emoji stay whole');
const id = 'a'.repeat(32);
assert.strictEqual(core.notionId(`https://www.notion.so/me/My-page-${id}?v=${'b'.repeat(32)}`), id);
assert.strictEqual(core.notionId('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), id);
assert.strictEqual(core.notionId('https://example.com'), '');

let limited = true;
let created;
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk)).on('end', () => {
    const answer = (status, json, headers = {}) => { response.writeHead(status, headers); response.end(JSON.stringify(json)); };
    if (request.headers.authorization !== 'Bearer good') return answer(401, {});
    if (request.url === `/v1/databases/${id}`) return answer(200, { data_sources: [{ id: 'DS' }] });
    if (request.url === '/v1/data_sources/DS') return answer(200, { properties: { Name: { type: 'title' }, Tags: { type: 'multi_select' }, URL: { type: 'url' } } });
    if (request.url === '/v1/pages') {
      if (limited) { limited = false; return answer(429, {}, { 'Retry-After': '1' }); }
      created = JSON.parse(Buffer.concat(chunks));
      return answer(200, { id: 'P' });
    }
    return answer(404, { message: 'not found' });
  });
}).listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const client = net.notion({ token: 'good', page: id }, base);
    const target = await client.target();
    assert.deepStrictEqual(target, { kind: 'database', parent: { type: 'data_source_id', data_source_id: 'DS' }, title: 'Name', tags: 'Tags', url: 'URL', date: undefined });
    assert.strictEqual(await client.createPage(core.notionPage(chat, core.edited(chat, links), target)), 'P', 'waits when Notion asks to slow down');
    assert.strictEqual(created.properties.URL.url, 'https://example.com/article');
    assert.deepStrictEqual(created.properties.Tags.multi_select, [{ name: 'telegram' }, { name: 'Sample channel' }]);
    await assert.rejects(net.notion({ token: 'bad', page: id }, base).target(), /refused the token/);
    await assert.rejects(net.notion({ token: 'good', page: 'c'.repeat(32) }, base).target(), /Connections/);
    console.log('ok — edge cases and Notion');
  } catch (error) { console.error(error); process.exitCode = 1; }
  server.close();
});
