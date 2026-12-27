// Telegram Sorter: walk through an exported channel post by post and send
// each one where the user chooses. Nothing is sent automatically.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');
const core = globalThis.TelegramSorterCore;
const net = globalThis.TelegramSorterNet;
const files = globalThis.TelegramSorterFiles;

const SETTINGS_FILE = path.join(os.homedir(), '.eagle-telegram-sorter.json');
// Progress lives next to the export, so it travels with it.
const STATE_FILE = 'telegram-sorter-state.json';
const TRASH_ROWS = 200;

const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const emptyState = () => ({ version: 1, posts: {}, folders: {} });
let settings = readJson(SETTINGS_FILE) || {};
let exportDir = '';
let chats = [];
let chat = null;
let posts = [];
let positions = new Map(); // post key → index in posts
let state = emptyState();
let view = 'todo';
let currentKey = '';
let shownMedia = ''; // the post whose media is on screen
let trashRows = TRASH_ROWS;

// --- files -----------------------------------------------------------------
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function writeJson(file, value, options) {
  // Write then rename, so a crash never leaves half a file behind.
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), options);
  fs.renameSync(temporary, file);
}
function saveSettings() {
  // Holds API keys: readable by this user only.
  try { writeJson(SETTINGS_FILE, settings, { mode: 0o600 }); }
  catch (error) { toast(`Could not save the settings: ${error.message}`, true); }
}
let saveTimer;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!exportDir) return;
  try { writeJson(path.join(exportDir, STATE_FILE), state); }
  catch (error) { toast(`Progress is not being saved: ${error.message}`, true); }
}
// Typing saves at most a few times a second.
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveState, 400); }
// Edits typed in the last moment, before another export opens or the window closes.
function flushState() { if (saveTimer) saveState(); }

// --- loading ---------------------------------------------------------------
async function pickFolder(title) {
  if (globalThis.eagle?.dialog?.showOpenDialog) {
    const result = await eagle.dialog.showOpenDialog({ properties: ['openDirectory'], title });
    return result?.canceled ? '' : pickedPath(result);
  }
  return prompt(title, '') || '';
}

// Eagle versions answer the dialog as { filePaths: [...] }, as an array, or as
// a single path; accept all of them.
function pickedPath(result) {
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return result[0] || '';
  return result?.filePaths?.[0] || result?.filePath || result?.path || '';
}

async function chooseExport() {
  if (stillSending()) return;
  try {
    const folder = await pickFolder('Select the Telegram export folder');
    if (!folder) return;
    const found = findExportFolder(folder);
    if (!found) { toast(`No result.json in ${folder} or its subfolders. Export the channel with format "Machine-readable JSON".`, true); return; }
    await loadExport(found);
  } catch (error) {
    toast(`Could not open the export: ${error.message || error}`, true);
  }
}

// The chosen folder, or the export inside it (Telegram Desktop puts exports in
// ChatExport_<date> folders); with several, the newest.
function findExportFolder(folder) {
  if (/result\.json$/i.test(folder) && fs.existsSync(folder)) return path.dirname(folder);
  if (fs.existsSync(path.join(folder, 'result.json'))) return folder;
  const candidates = [];
  const scan = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      if (fs.existsSync(path.join(child, 'result.json'))) candidates.push(child);
      else if (depth < 2) scan(child, depth + 1);
    }
  };
  scan(folder, 1);
  const mtime = dir => { try { return fs.statSync(path.join(dir, 'result.json')).mtimeMs; } catch { return 0; } };
  return candidates.sort((a, b) => mtime(b) - mtime(a))[0] || '';
}

async function loadExport(folder) {
  toast('Reading the export…');
  // Lets the message appear before a large file blocks the window.
  await new Promise(resolve => setTimeout(resolve, 30));
  let json;
  try { json = JSON.parse(await fs.promises.readFile(path.join(folder, 'result.json'), 'utf8')); }
  catch (error) {
    toast(error.code === 'ERR_STRING_TOO_LONG' || error.code === 'ERR_FS_FILE_TOO_LARGE'
      ? 'This export is too large to open (over 500 MB of text). Export one channel at a time, or a shorter period.'
      : 'result.json is damaged or incomplete. Export the channel again.', true);
    return;
  }
  const found = core.readChats(json);
  if (!found.length) { toast('No messages in this result.json.', true); return; }

  if (stillSending()) return;
  flushState();
  const messages = [];
  exportDir = folder;
  chats = found;
  state = readState(folder, messages);
  settings.lastExport = folder;
  settings.exports = [folder, ...(settings.exports || []).filter(item => item !== folder)].slice(0, 20);
  saveSettings();
  const select = $('#chat-select');
  select.hidden = chats.length < 2;
  select.innerHTML = chats.map((item, index) => `<option value="${index}">${escapeHtml(item.name || 'Chat')}</option>`).join('');
  selectChat(0);
  if (posts.skipped) messages.push(`${posts.skipped} message${posts.skipped > 1 ? 's' : ''} without photos, videos, files or text left out.`);
  toast(messages.join(' ') || `${posts.length} posts.`);
}

function readState(folder, messages) {
  const file = path.join(folder, STATE_FILE);
  if (fs.existsSync(file)) {
    const saved = readJson(file);
    if (saved?.posts) return { ...saved, folders: saved.folders || {} };
    // Keep the unreadable file: starting over would otherwise overwrite it.
    try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { /* read-only */ }
    messages.push('The saved progress was unreadable. It was set aside and sorting starts over.');
    return emptyState();
  }
  // The same channel exported again: take over the progress of the last export,
  // so posts sorted then are not sent twice.
  const fresh = emptyState();
  for (const item of chats) {
    const prefix = `${item.id}:`;
    for (const earlier of settings.exports || []) {
      if (earlier === folder) continue;
      const saved = readJson(path.join(earlier, STATE_FILE));
      const entries = Object.entries(saved?.posts || {}).filter(([key]) => key.startsWith(prefix));
      if (!entries.length) continue;
      Object.assign(fresh.posts, Object.fromEntries(entries));
      if (saved.folders?.[item.id]) fresh.folders[item.id] = saved.folders[item.id];
      break;
    }
  }
  if (Object.keys(fresh.posts).length) messages.push('Progress from your earlier export of this channel was carried over.');
  return fresh;
}

function selectChat(index) {
  chat = chats[index];
  posts = core.buildPosts(chat);
  positions = new Map(posts.map((post, position) => [post.key, position]));
  $('#chat-name').textContent = chats.length < 2 ? chat.name || '' : '';
  view = 'todo';
  shownMedia = '';
  currentKey = visiblePosts()[0]?.key || '';
  render();
}

// Media of a post on disk. A path that leaves the export folder counts as missing.
function mediaFiles(post) {
  return post.media.map(item => {
    const file = path.resolve(exportDir, item.path);
    const inside = !path.relative(exportDir, file).startsWith('..') && !path.isAbsolute(path.relative(exportDir, file));
    return { ...item, file, exists: inside && fs.existsSync(file) };
  });
}

// --- apps ------------------------------------------------------------------
// parts(): what a post becomes in the app, as pieces sent one by one. Each has
// a stable id, so after a failure only the missing pieces are sent again.
// unavailable(): why the app cannot take the post, or ''.
const APPS = {
  eagle: {
    name: 'Eagle', key: 'E', noun: 'item',
    unavailable: post => post.media.length || post.links.length ? ''
      : post.missing ? 'This post\'s files were not included in the export.' : 'Nothing for Eagle: no photos, videos, files or links.',
    async parts(post) {
      const media = mediaFiles(post).filter(item => item.exists);
      if (post.media.length && !media.length && !post.links.length) throw new Error('This post\'s files are missing from the export folder.');
      const folderId = await eagleFolderId();
      if (media.length) {
        return core.eagleItems(chat, { ...post, media }, relative => path.resolve(exportDir, relative))
          .map((item, index) => ({ id: media[index].path, send: () => net.eagle.addFromPath({ ...item, folderId }) }));
      }
      return core.eagleBookmarks(chat, post).map(({ url, ...options }) => ({
        id: url, send: () => eagle.item.addBookmark(url, { ...options, folders: [folderId] })
      }));
    }
  },
  obsidian: {
    name: 'Obsidian', key: 'O', noun: 'note',
    ready: () => settings.obsidian?.folder ? '' : 'Choose your Obsidian vault in Settings.',
    unavailable: () => '',
    parts: async post => [folderPart(post, { root: settings.obsidian.folder, subfolder: 'Telegram', obsidian: true }, settings.obsidian.media !== false)]
  },
  notion: {
    name: 'Notion', key: 'N', noun: 'page',
    ready: () => settings.notion?.token && settings.notion?.page ? '' : 'Set the Notion token and page in Settings.',
    unavailable: post => post.text || post.links.length ? '' : 'Nothing for Notion: no links and no text.',
    async parts(post) {
      const client = net.notion(settings.notion);
      const target = await client.target();
      return [{ id: 'page', send: () => client.createPage(core.notionPage(chat, post, target)) }];
    }
  },
  karakeep: {
    name: 'Karakeep', key: 'K', noun: 'bookmark',
    ready: () => settings.url && settings.apiKey ? '' : 'Set the Karakeep address and API key in Settings.',
    unavailable: post => post.text || post.links.length ? '' : 'Nothing for Karakeep: no links and no text.',
    async parts(post) {
      const client = net.karakeep(settings);
      return core.karakeepBookmarks(chat, post).map(bookmark => ({
        id: bookmark.body.url || 'note',
        send: async () => {
          const result = await client.addBookmark(bookmark.body, bookmark.tags);
          return result.alreadyExists ? 'already there' : result.tagsFailed ? 'saved without tags' : '';
        }
      }));
    }
  },
  folder: {
    name: 'Folder', key: 'F', noun: 'note',
    ready: () => settings.folder?.folder ? '' : 'Choose the folder in Settings.',
    unavailable: () => '',
    parts: async post => [folderPart(post, { root: settings.folder.folder }, true)]
  }
};
function folderPart(post, target, withMedia) {
  const sources = withMedia ? mediaFiles(post).filter(item => item.exists).map(item => ({ from: item.file, kind: item.kind })) : [];
  const from = chat;
  return { id: 'note', send: async () => { await files.savePost(from, post, sources, target); } };
}
// Before there was a choice of apps, a Karakeep address meant Karakeep was in use.
const isEnabled = id => id === 'eagle' || (settings.apps ? Boolean(settings.apps[id]) : id === 'karakeep' && Boolean(settings.url));
const enabledApps = () => Object.keys(APPS).filter(isEnabled);

async function eagleFolderId() {
  const target = chat;
  const name = `Telegram · ${target.name || target.id}`;
  const flat = list => (list || []).flatMap(folder => [folder, ...flat(folder.children)]);
  const folders = flat(await net.eagle.folders());
  // The saved folder may be deleted, or belong to another Eagle library.
  const existing = folders.find(folder => folder.id === state.folders[target.id]) || folders.find(folder => folder.name === name);
  const id = existing?.id || (await net.eagle.createFolder(name))?.id;
  if (!id) throw new Error('Eagle did not create the folder for this channel.');
  state.folders[target.id] = id;
  return id;
}

// --- state helpers ---------------------------------------------------------
const stateKey = post => `${chat.id}:${post.key}`;
const entryOf = post => state.posts[stateKey(post)] || {};
const isSorted = post => { const entry = entryOf(post); return Boolean(entry.trash || Object.keys(APPS).some(id => entry[id])); };
function update(post, changes) {
  state.posts[stateKey(post)] = { ...entryOf(post), ...changes, at: new Date().toISOString() };
  saveState();
}

function visiblePosts() {
  if (view === 'trash') return posts.filter(post => entryOf(post).trash);
  if (view === 'todo') return posts.filter(post => !isSorted(post));
  return posts.filter(post => !entryOf(post).trash);
}
const currentPost = () => posts[positions.get(currentKey)] || null;
const editedPost = post => core.edited(chat, post, entryOf(post).edits);
function setEdits(post, changes) {
  const edits = { ...(entryOf(post).edits || {}), ...changes };
  state.posts[stateKey(post)] = { ...entryOf(post), edits };
  saveSoon();
}

// Moves within the current view. The post on screen stays until the user
// moves on, so one post can go to several apps.
function move(step) {
  commitTag();
  // Back walks every post that is not in Trash, so a post sorted a moment ago
  // can be revisited (to send it to the other app as well, for example).
  const list = step < 0 && view === 'todo' ? posts.filter(post => !entryOf(post).trash) : visiblePosts();
  const position = positions.get(currentKey) ?? -1;
  const next = step > 0
    ? list.find(post => positions.get(post.key) > position)
    : list.filter(post => positions.get(post.key) < position).pop();
  if (next) currentKey = next.key;
  else if (step > 0 && view === 'todo') {
    const skipped = list.find(post => post.key !== currentKey);
    if (skipped) { currentKey = skipped.key; toast('Back to the first post you skipped.'); }
    else if (!list.length) currentKey = '';
    else toast('This is the last post to sort.');
  }
  render();
}

// --- sending ---------------------------------------------------------------
// Posts are sent one after another in the background, so the user can go on to
// the next post at once.
let queue = Promise.resolve();
const sending = new Set(); // "<app>/<state key>"
const sendingKey = (id, post) => `${id}/${stateKey(post)}`;
function stillSending() {
  if (sending.size) toast('Still sending. Wait a moment, then try again.', true);
  return sending.size > 0;
}

function send(id, post) {
  const app = APPS[id];
  if (!post || !isEnabled(id)) return;
  if (entryOf(post)[id]) { toast(`Already in ${app.name}. "Send again" is next to the green mark.`); return; }
  if (sending.has(sendingKey(id, post))) return;
  commitTag();
  const edited = editedPost(post); // as it is now, whatever is typed later
  const problem = app.ready?.() || app.unavailable(edited);
  if (problem) { toast(problem, true); return; }
  sending.add(sendingKey(id, post));
  render();
  queue = queue.then(() => sendParts(id, post, edited))
    .catch(error => toast(`${app.name}: ${error.message || error}`, true))
    .then(() => { sending.delete(sendingKey(id, post)); render(); });
}

async function sendParts(id, post, edited) {
  const app = APPS[id];
  const parts = await app.parts(edited);
  if (!parts.length) throw new Error('nothing to send.');
  const done = new Set(entryOf(post).partial?.[id] || []);
  const problems = [];
  const remarks = [];
  for (const part of parts) {
    if (done.has(part.id)) continue;
    try {
      const remark = await part.send();
      if (typeof remark === 'string' && id === 'karakeep' && remark) remarks.push(remark);
      done.add(part.id);
    } catch (error) {
      problems.push(error.message || String(error));
      if (error.code) break; // the app itself is unreachable
    }
  }
  const { [id]: _, ...partial } = entryOf(post).partial || {};
  if (problems.length) {
    if (done.size) update(post, { partial: { ...partial, [id]: [...done] } });
    throw new Error(done.size ? `${done.size} of ${parts.length} saved. ${problems[0]} Press ${app.key} to send the rest.` : problems[0]);
  }
  update(post, { [id]: parts.length, partial });
  const missing = id === 'eagle' ? mediaFiles(edited).filter(item => !item.exists).length : 0;
  if (missing) remarks.push(`${missing} missing from the export`);
  toast(`Saved to ${app.name}: ${parts.length} ${app.noun}${parts.length > 1 ? 's' : ''}${remarks.length ? ` (${[...new Set(remarks)].join(', ')})` : ''}.`);
}

function toggleTrash(post) {
  if (!post) return;
  const trash = !entryOf(post).trash;
  update(post, { trash });
  toast(trash ? 'Moved to Trash. Restore it from the Trash tab.' : 'Restored.');
  if (trash) move(1);
  else render();
}

// --- rendering -------------------------------------------------------------
function render() {
  const loaded = Boolean(chat);
  let sorted = 0;
  let trashed = 0;
  for (const post of posts) { if (isSorted(post)) sorted++; if (entryOf(post).trash) trashed++; }
  const counts = { todo: posts.length - sorted, all: posts.length - trashed, trash: trashed };
  for (const [name, value] of Object.entries(counts)) $(`#count-${name}`).textContent = loaded ? value : '';
  all('.tab').forEach(tab => tab.classList.toggle('active', tab.dataset.view === view));
  $('#bar').hidden = $('#progress').hidden = !loaded;
  $('#progress span').style.width = posts.length ? `${100 * sorted / posts.length}%` : '0';
  const inTrash = view === 'trash';
  const list = visiblePosts();
  const post = inTrash ? null : currentPost();
  $('#empty').hidden = loaded;
  $('#trash-list').hidden = !loaded || !inTrash;
  $('#done').hidden = !loaded || inTrash || Boolean(post);
  $('#card').hidden = $('#actions').hidden = !post;
  if (inTrash) renderTrash(list);
  if (post) renderPost(post, list);
}

function renderPost(post, list) {
  const position = list.indexOf(post);
  $('#post-date').textContent = new Date(post.date || post.unix * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  $('#post-position').textContent = position >= 0 ? `${position + 1} of ${list.length}` : 'sorted';
  $('#post-forwarded').textContent = post.forwardedFrom ? `Forwarded from ${post.forwardedFrom}` : '';
  renderMedia(post);
  const shown = editedPost(post);
  const entry = entryOf(post);
  // Do not overwrite a field the user is typing in.
  if (document.activeElement !== $('#edit-title')) $('#edit-title').value = shown.title;
  if (document.activeElement !== $('#edit-text')) $('#edit-text').value = shown.text;
  fitText();
  renderTags(shown);
  renderLinks(post, shown);
  $('#edit-reset').hidden = !entry.edits || !Object.keys(entry.edits).length;
  renderStatus(post, shown, entry);
  $('#act-apps').innerHTML = enabledApps().map(id => {
    const app = APPS[id];
    const reason = entry[id] ? `Already in ${app.name}` : app.unavailable(shown);
    const off = reason || sending.has(sendingKey(id, post));
    return `<button data-send="${id}" class="${id === 'eagle' ? 'primary' : 'app-button'}"${off ? ' disabled' : ''} title="${escapeHtml(reason)}">${app.name} <kbd>${app.key}</kbd></button>`;
  }).join('') + (enabledApps().length < 2 ? '<button class="secondary" data-open-settings title="Obsidian, Notion, Karakeep or a folder">+ App</button>' : '');
  $('#act-trash').innerHTML = entry.trash ? 'Restore <kbd>Del</kbd>' : 'Trash <kbd>Del</kbd>';
}

// Only when the post changes: a rebuilt video would start over.
function renderMedia(post) {
  const key = `${exportDir}/${stateKey(post)}`;
  if (key === shownMedia) return;
  shownMedia = key;
  $('#main').scrollTop = 0;
  const media = mediaFiles(post);
  const gone = media.filter(item => !item.exists).length;
  const present = media.filter(item => item.exists);
  const missing = [
    post.missing && `${post.missing} file${post.missing > 1 ? 's were' : ' was'} not included in the export.`,
    gone && `${gone} file${gone > 1 ? 's are' : ' is'} missing from the export folder.`
  ].filter(Boolean).join(' ');
  const node = $('#post-media');
  node.innerHTML = present.map(item => {
    const url = pathToFileURL(item.file).href;
    const file = escapeHtml(item.file);
    if (item.kind === 'image') return `<img src="${escapeHtml(url)}" data-file="${file}" alt="" title="Open" loading="lazy" decoding="async">`;
    if (item.kind === 'video') return `<video src="${escapeHtml(url)}" controls preload="metadata" muted></video>`;
    return `<button class="file" data-file="${file}">📄 ${escapeHtml(item.name || path.basename(item.path))}</button>`;
  }).join('') + (missing ? `<div class="missing">${missing}</div>` : '');
  node.scrollTop = 0;
  node.classList.toggle('single', present.length === 1);
  node.classList.toggle('pair', present.length === 2);
  node.classList.toggle('few', present.length > 1 && present.length < 5);
  $('#card').classList.toggle('has-media', present.length > 0);
}

function renderStatus(post, shown, entry) {
  const marks = Object.entries(APPS).map(([id, app]) => {
    if (sending.has(sendingKey(id, post))) return `<span class="busy">Sending to ${app.name}…</span>`;
    if (entry[id]) return `<span>✓ ${app.name}${entry[id] > 1 ? ` · ${entry[id]}` : ''} <button class="link" data-again="${id}">Send again</button></span>`;
    if (entry.partial?.[id]) return `<span class="partial">${app.name}: only ${entry.partial[id].length} saved. Press ${app.key} for the rest.</span>`;
    return '';
  });
  const textOnly = !post.media.length && !shown.links.length && shown.text && enabledApps().length < 2;
  $('#post-status').innerHTML = marks.join('')
    + (entry.trash ? '<span class="trashed">In Trash</span>' : '')
    + (textOnly ? '<span class="tip">Text only, so not for Eagle. <button class="link" data-open-settings>Choose an app for notes</button></span>' : '');
}

function renderTags(shown) {
  $('#edit-tags').innerHTML = shown.tags.map(tag =>
    `<span class="tag"><span>${escapeHtml(tag)}</span><button data-remove-tag="${escapeHtml(tag)}" title="Remove tag" aria-label="Remove tag ${escapeHtml(tag)}">×</button></span>`).join('');
}
function renderLinks(post, shown) {
  const kept = new Set(shown.links);
  $('#post-links').innerHTML = post.links.map(link => {
    const removed = !kept.has(link);
    const label = removed ? 'Keep this link' : 'Do not send this link';
    return `<span class="link-row${removed ? ' removed' : ''}"><a href="${escapeHtml(link)}" data-external>${escapeHtml(link)}</a>`
      + `<button data-toggle-link="${escapeHtml(link)}" title="${label}" aria-label="${label}">${removed ? '↺' : '×'}</button></span>`;
  }).join('');
}
function fitText() {
  const area = $('#edit-text');
  const { scrollTop } = $('#main');
  area.style.height = 'auto';
  area.style.height = `${area.scrollHeight + 2}px`;
  $('#main').scrollTop = scrollTop; // collapsing a long text moves the page
}

function renderTrash(trashed) {
  const linked = trashed.some(post => core.postLink(chat, post));
  $('#trash-list').innerHTML = trashed.length ? `
    <div class="tools"><span class="hint">Trash only hides posts here. ${linked ? 'To delete them from Telegram, copy the links and remove the posts there.' : 'Nothing is deleted in Telegram.'}</span>
      ${linked ? '<button class="secondary small" id="copy-links">Copy Telegram links</button>' : ''}</div>
    ${trashed.slice(0, trashRows).map(post => {
      const link = core.postLink(chat, post);
      return `<div class="item"><small>${core.formatDate(post)}</small>
      <p>${escapeHtml(core.firstLine(post.text) || `${post.media.length} media`)}</p>
      ${link ? `<a href="${escapeHtml(link)}" data-external>Open</a>` : ''}
      <button class="secondary small" data-restore="${escapeHtml(post.key)}">Restore</button></div>`;
    }).join('')}
    ${trashed.length > trashRows ? `<p><button class="link" id="more-trash">Show more (${trashed.length - trashRows})</button></p>` : ''}`
    : '<p class="hint">Trash is empty.</p>';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

let toastTimer;
function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('error', error);
  // Above the buttons, however many rows they take.
  node.style.bottom = `${$('#actions').offsetHeight + 16}px`;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), Math.max(error ? 5000 : 2500, message.length * 55));
}

function openExternal(url) {
  if (globalThis.eagle?.shell?.openExternal) eagle.shell.openExternal(url);
  else window.open(url, '_blank');
}
function openFile(file) {
  if (globalThis.eagle?.shell?.openPath) eagle.shell.openPath(file);
  else openExternal(pathToFileURL(file).href);
}

// --- theme -----------------------------------------------------------------
// "Match Eagle" follows Eagle's own theme (LIGHT, LIGHTGRAY, GRAY, DARK…);
// outside Eagle it follows the system.
function applyTheme(eagleTheme) {
  const choice = settings.theme || 'auto';
  const fromEagle = eagleTheme || globalThis.eagle?.app?.theme;
  const theme = choice !== 'auto' ? choice
    : fromEagle ? (/^(light|lightgray)$/i.test(String(fromEagle)) ? 'light' : 'dark')
    : '';
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

// --- settings --------------------------------------------------------------
function notice(node, message, stateName = '') {
  node.hidden = !message;
  node.textContent = message;
  node.dataset.state = stateName;
}
function showApps() {
  all('[data-enable]').forEach(box => box.closest('.app').classList.toggle('on', box.checked));
  all('[data-path]').forEach(node => { node.textContent = settings[node.dataset.path]?.folder || 'Not chosen yet'; });
}
function openSettings() {
  all('[data-enable]').forEach(box => { box.checked = isEnabled(box.dataset.enable); });
  $('#kk-url').value = settings.url || '';
  $('#kk-key').value = settings.apiKey || '';
  $('#kk-insecure').checked = Boolean(settings.insecure);
  $('#notion-token').value = settings.notion?.token || '';
  $('#notion-page').value = settings.notion?.page || '';
  $('#obsidian-media').checked = settings.obsidian?.media !== false;
  $('#theme-select').value = settings.theme || 'auto';
  notice($('#settings-status'), '');
  showApps();
  $('#settings').showModal();
}
function readSettingsForm() {
  settings.apps = Object.fromEntries(all('[data-enable]').map(box => [box.dataset.enable, box.checked]));
  settings.url = $('#kk-url').value.trim();
  settings.apiKey = $('#kk-key').value.trim();
  settings.insecure = $('#kk-insecure').checked;
  settings.notion = { token: $('#notion-token').value.trim(), page: $('#notion-page').value.trim() };
  settings.obsidian = { ...settings.obsidian, media: $('#obsidian-media').checked };
  settings.theme = $('#theme-select').value;
  saveSettings();
  applyTheme();
}

const TESTS = {
  eagle: async () => { await net.eagle.folders(); return 'Eagle\'s local API is reachable'; },
  karakeep: async () => `Karakeep: ${await net.karakeep(settings).test()}`,
  notion: async () => {
    const target = await net.notion(settings.notion).target();
    if (target.kind === 'page') return 'Notion: posts will be added as subpages';
    const columns = [target.tags, target.url, target.date].filter(Boolean);
    return `Notion: posts will be added as rows${columns.length ? `, filling ${columns.join(', ')}` : ''}`;
  }
};
async function test(id, node) {
  notice(node, 'Checking…');
  try { notice(node, `✓ ${await TESTS[id]()}`, 'success'); }
  catch (error) { notice(node, error.message, 'error'); }
}

// --- wiring ----------------------------------------------------------------
$('#open-export').addEventListener('click', chooseExport);
$('#open-first').addEventListener('click', chooseExport);
$('#chat-select').addEventListener('change', event => {
  if (stillSending()) { event.target.value = String(chats.indexOf(chat)); return; }
  selectChat(Number(event.target.value));
  event.target.blur();
});
all('.tab').forEach(tab => tab.addEventListener('click', () => {
  commitTag();
  view = tab.dataset.view;
  trashRows = TRASH_ROWS;
  const list = visiblePosts();
  if (!list.some(post => post.key === currentKey)) currentKey = list[0]?.key || '';
  render();
}));
$('#act-trash').addEventListener('click', () => toggleTrash(currentPost()));
$('#act-next').addEventListener('click', () => move(1));
$('#act-prev').addEventListener('click', () => move(-1));

// Editing: title and text save as you type; tags and links on click.
$('#edit-title').addEventListener('input', event => { const post = currentPost(); if (post) { setEdits(post, { title: event.target.value }); $('#edit-reset').hidden = false; } });
$('#edit-text').addEventListener('input', event => { const post = currentPost(); if (post) { setEdits(post, { text: event.target.value }); fitText(); $('#edit-reset').hidden = false; } });
// A new width wraps the text differently.
new ResizeObserver(fitText).observe($('#main'));

// A typed tag counts even without Enter, and never slips to the next post.
function commitTag() {
  const field = $('#add-tag');
  const tag = field.value.replace(/^#/, '').replace(/,$/, '').trim();
  field.value = '';
  const post = currentPost();
  if (post && tag) setEdits(post, { tags: [...editedPost(post).tags, tag] });
  return Boolean(tag);
}
$('#add-tag').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.target.value = ''; return; }
  if ((event.key !== 'Enter' && event.key !== ',') || event.isComposing) return;
  event.preventDefault();
  if (commitTag()) render();
});
$('#add-tag').addEventListener('blur', () => { if (commitTag()) render(); });
$('#edit-reset').addEventListener('click', () => {
  const post = currentPost();
  if (!post) return;
  const { edits, ...rest } = entryOf(post);
  state.posts[stateKey(post)] = rest;
  saveState();
  render();
  toast('Edits reset to the exported post.');
});

$('#settings').addEventListener('close', () => { readSettingsForm(); render(); });
$('#settings').addEventListener('change', event => {
  if (event.target.id === 'theme-select') { settings.theme = event.target.value; applyTheme(); }
  showApps();
});

document.addEventListener('click', async event => {
  const hit = selector => event.target.closest(selector);
  let node;
  if ((node = hit('a[data-external]'))) { event.preventDefault(); openExternal(node.getAttribute('href')); return; }
  if ((node = hit('[data-url]'))) { openExternal(node.dataset.url); return; }
  if ((node = hit('[data-file]'))) { openFile(node.dataset.file); return; }
  if (hit('[data-open-settings]')) { openSettings(); return; }
  if ((node = hit('[data-test]'))) { readSettingsForm(); test(node.dataset.test, $('#settings-status')); return; }
  if ((node = hit('[data-pick]'))) {
    const id = node.dataset.pick;
    try {
      const folder = await pickFolder(id === 'obsidian' ? 'Select your Obsidian vault' : 'Select the folder for posts');
      if (folder) { settings[id] = { ...settings[id], folder }; saveSettings(); showApps(); }
    } catch (error) { notice($('#settings-status'), error.message || String(error), 'error'); }
    return;
  }
  if ((node = hit('[data-send]'))) { send(node.dataset.send, currentPost()); return; }
  if ((node = hit('[data-restore]'))) { const post = posts[positions.get(node.dataset.restore)]; if (post) { update(post, { trash: false }); render(); } return; }
  if (event.target.id === 'more-trash') { trashRows += 500; render(); return; }
  if (event.target.id === 'copy-links') {
    const links = visiblePosts().map(post => core.postLink(chat, post)).filter(Boolean).join('\n');
    try {
      await (globalThis.eagle?.clipboard?.writeText ? eagle.clipboard.writeText(links) : navigator.clipboard.writeText(links));
      toast('Telegram links copied.');
    } catch { toast('Could not copy the links.', true); }
    return;
  }
  const post = currentPost();
  if (!post) return;
  if ((node = hit('[data-again]'))) {
    const app = APPS[node.dataset.again];
    update(post, { [node.dataset.again]: 0 });
    render();
    toast(`Press ${app.key} to send it again. What is already in ${app.name} stays there.`);
  } else if ((node = hit('[data-remove-tag]'))) {
    setEdits(post, { tags: editedPost(post).tags.filter(tag => tag !== node.dataset.removeTag) });
    render();
  } else if ((node = hit('[data-toggle-link]'))) {
    const removed = new Set(entryOf(post).edits?.removedLinks || []);
    const link = node.dataset.toggleLink;
    if (!removed.delete(link)) removed.add(link);
    setEdits(post, { removedLinks: [...removed] });
    render();
  }
});

// Physical keys (event.code), so E and K also work in the Ukrainian layout.
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.target.closest?.('#card input, #card textarea')) { event.target.blur(); return; }
  if (!chat || view === 'trash' || $('#settings').open || event.target.closest?.('input, textarea, select')) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const app = enabledApps().find(id => event.code === `Key${APPS[id].key}`);
  const action = app ? () => send(app, currentPost())
    : event.code === 'Delete' || event.code === 'Backspace' ? () => toggleTrash(currentPost())
    : event.code === 'Space' || event.code === 'ArrowRight' ? () => move(1)
    : event.code === 'ArrowLeft' ? () => move(-1) : null;
  if (!action) return;
  event.preventDefault();
  // A held key walks through posts but never sends or trashes a row of them.
  if (event.repeat && !event.code.startsWith('Arrow')) return;
  action();
});

window.addEventListener('beforeunload', flushState);
const start = () => {
  applyTheme();
  globalThis.eagle?.onThemeChanged?.(theme => applyTheme(theme));
  globalThis.eagle?.onPluginBeforeExit?.(flushState);
  render();
  test('eagle', $('#eagle-status'));
  if (settings.lastExport && fs.existsSync(path.join(settings.lastExport, 'result.json'))) loadExport(settings.lastExport);
};
if (globalThis.eagle?.onPluginCreate) eagle.onPluginCreate(start);
else start();
