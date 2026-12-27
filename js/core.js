// Reads a Telegram Desktop export (result.json) and turns it into posts that
// can be sent to Eagle, Karakeep, Notion or a folder. No UI and no I/O here, so
// it runs both in the Eagle plugin and in Node for tests.
(function (root) {
  // Not useful as references or reading material.
  const SKIPPED_MEDIA = new Set(['sticker', 'voice_message', 'audio_file']);
  const VIDEO_MEDIA = new Set(['video_file', 'animation', 'video_message']);

  // A single-channel export is the chat itself; a full-account export lists
  // chats under chats.list.
  function readChats(json) {
    if (Array.isArray(json?.messages)) return [json];
    return (json?.chats?.list || []).filter(chat => Array.isArray(chat.messages));
  }

  function entitiesOf(message) {
    if (Array.isArray(message.text_entities)) return message.text_entities;
    if (typeof message.text === 'string') return [{ type: 'plain', text: message.text }];
    return (message.text || []).map(part => typeof part === 'string' ? { type: 'plain', text: part } : part);
  }

  function plainText(entities) {
    return entities.map(entity => entity.text || '').join('').trim();
  }

  function linksOf(entities) {
    const links = entities.flatMap(entity => {
      if (entity.type === 'link') return [/^https?:\/\//i.test(entity.text) ? entity.text : `https://${entity.text}`];
      if (entity.type === 'text_link' && entity.href) return [entity.href];
      return [];
    });
    return [...new Set(links.filter(link => /^https?:\/\//i.test(link)))];
  }

  function hashtagsOf(entities) {
    return [...new Set(entities.filter(entity => entity.type === 'hashtag')
      .map(entity => entity.text.replace(/^#/, '')).filter(Boolean))];
  }

  // Telegram writes "(File not included. Change data exporting settings to
  // download.)" in place of a path when a file was left out of the export.
  const isMissing = value => typeof value === 'string' && value.startsWith('(');

  function mediaOf(message) {
    const media = [];
    let missing = 0;
    if (message.photo) {
      if (isMissing(message.photo)) missing++;
      else media.push({ path: message.photo, kind: 'image' });
    }
    if (message.file && !SKIPPED_MEDIA.has(message.media_type)) {
      if (isMissing(message.file)) missing++;
      else {
        const mime = message.mime_type || '';
        const kind = VIDEO_MEDIA.has(message.media_type) || mime.startsWith('video/') ? 'video'
          : mime.startsWith('image/') ? 'image' : 'file';
        media.push({ path: message.file, kind, name: message.file_name || '' });
      }
    }
    return { media, missing };
  }

  // An album arrives as several messages sent in the same second; the caption
  // sits on one of them. Merge them back into one post. The export does not
  // name albums, so everything Telegram guarantees about one is checked: at most
  // 10 items with neighbouring ids, one sender, one origin, and photos and
  // videos never mixed with files.
  const ALBUM_LIMIT = 10;
  function albumKind(message) {
    if (message.photo) return 'visual';
    if (!message.file || SKIPPED_MEDIA.has(message.media_type)) return '';
    if (message.media_type === 'video_file') return 'visual';
    return message.media_type ? '' : 'file';
  }
  function isSameAlbum(post, message, text) {
    const last = post.messages[post.messages.length - 1];
    const kind = albumKind(message);
    return kind !== '' && kind === albumKind(last)
      && Math.abs(unixOf(message) - unixOf(last)) <= 1
      && message.id - post.ids[0] < ALBUM_LIMIT
      && message.from_id === last.from_id
      && (message.forwarded_from || '') === (last.forwarded_from || '')
      && (!text || !post.text);
  }

  const unixOf = message => Number(message.date_unixtime) || Date.parse(message.date) / 1000 || 0;

  function buildPosts(chat) {
    const posts = [];
    // Messages with nothing to sort (voice, audio, stickers, polls…).
    posts.skipped = 0;
    for (const message of chat.messages || []) {
      if (message.type !== 'message') continue;
      const entities = entitiesOf(message);
      const { media, missing } = mediaOf(message);
      const text = plainText(entities);
      const previous = posts[posts.length - 1];
      if (previous && isSameAlbum(previous, message, text)) {
        previous.messages.push(message);
        previous.ids.push(message.id);
        previous.media.push(...media);
        previous.missing += missing;
        if (text) previous.text = text;
        previous.links = [...new Set([...previous.links, ...linksOf(entities)])];
        previous.hashtags = [...new Set([...previous.hashtags, ...hashtagsOf(entities)])];
        continue;
      }
      if (!text && !media.length && !missing) { posts.skipped++; continue; }
      posts.push({
        key: String(message.id),
        ids: [message.id],
        messages: [message],
        date: message.date,
        unix: unixOf(message),
        author: message.from || chat.name || '',
        forwardedFrom: message.forwarded_from || '',
        text,
        links: linksOf(entities),
        hashtags: hashtagsOf(entities),
        media,
        missing
      });
    }
    return posts;
  }

  // Private channels have no public address; t.me/c/<id>/<post> opens the
  // post in Telegram for members. Personal chats and basic groups have no links.
  function postLink(chat, post) {
    if (chat.type && !/channel|supergroup/.test(chat.type)) return '';
    const id = String(chat.id || '').replace(/^-100/, '');
    return id ? `https://t.me/c/${id}/${post.ids[0]}` : '';
  }

  function formatDate(post) {
    // The export's own date is in the user's time zone; date_unixtime would move
    // posts made around midnight to another day.
    return /^\d{4}-\d{2}-\d{2}/.test(post.date || '') ? post.date.slice(0, 10) : new Date(post.unix * 1000).toISOString().slice(0, 10);
  }

  function defaultTags(chat, post) {
    return [...new Set(['telegram', chat.name, ...post.hashtags].filter(Boolean))];
  }

  // The post as the user edited it: title, text, tags and which links to keep.
  // Anything not edited keeps the value from the export.
  function edited(chat, post, edits = {}) {
    const text = typeof edits.text === 'string' ? edits.text.trim() : post.text;
    const removed = new Set(edits.removedLinks || []);
    return {
      ...post,
      text,
      title: typeof edits.title === 'string' && edits.title.trim() ? edits.title.trim().slice(0, 200) : firstLine(text),
      titleEdited: typeof edits.title === 'string' && Boolean(edits.title.trim()),
      tags: Array.isArray(edits.tags) ? [...new Set(edits.tags.map(tag => String(tag).trim()).filter(Boolean))] : defaultTags(chat, post),
      links: post.links.filter(link => !removed.has(link))
    };
  }
  const tagsFor = (chat, post) => post.tags || defaultTags(chat, post);

  function noteFor(chat, post) {
    return [
      post.text,
      post.forwardedFrom && `Forwarded from: ${post.forwardedFrom}`,
      `Telegram: ${postLink(chat, post) || chat.name} (${formatDate(post)})`
    ].filter(Boolean).join('\n\n');
  }

  // Hashtags become tags, so leave them out of titles.
  function firstLine(text) {
    const line = text.split('\n').map(part => part.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim()).find(Boolean) || '';
    return line.slice(0, 120);
  }

  const annotationFor = (chat, post) => [noteFor(chat, post), ...post.links].join('\n').slice(0, 15000);

  // A post without media still has a place in Eagle: its links, as bookmarks.
  function eagleBookmarks(chat, post) {
    const title = post.title || firstLine(post.text);
    return post.links.map(url => ({
      url,
      name: post.links.length > 1 || !title || /^https?:/i.test(title) ? hostAndPath(url) : title,
      tags: tagsFor(chat, post),
      annotation: annotationFor(chat, post)
    }));
  }
  function hostAndPath(url) {
    try { const { hostname, pathname } = new URL(url); return `${hostname.replace(/^www\./, '')}${pathname === '/' ? '' : pathname}`.slice(0, 120); }
    catch { return url.slice(0, 120); }
  }

  // One Eagle item per media file. join() builds the absolute path.
  function eagleItems(chat, post, join) {
    const title = post.title || firstLine(post.text) || `${chat.name} ${formatDate(post)}`;
    const annotation = annotationFor(chat, post);
    return post.media.map((item, index) => ({
      path: join(item.path),
      name: post.media.length > 1 ? `${title} ${String(index + 1).padStart(2, '0')}` : title,
      website: post.links[0] || postLink(chat, post),
      tags: tagsFor(chat, post),
      annotation
    }));
  }

  // One Karakeep link bookmark per link; a post without links becomes a note.
  function karakeepBookmarks(chat, post) {
    const createdAt = new Date(post.unix * 1000).toISOString();
    const note = noteFor(chat, post);
    if (post.links.length) {
      return post.links.map(url => ({ body: { type: 'link', url, note, ...(post.titleEdited ? { title: post.title } : {}), createdAt }, tags: tagsFor(chat, post) }));
    }
    if (!post.text) return [];
    return [{ body: { type: 'text', text: note, title: post.title || firstLine(post.text), createdAt }, tags: tagsFor(chat, post) }];
  }

  // --- notes in a folder (Obsidian, OrcaBox, any app that reads files) -----
  // Safe on Windows and macOS, and in Obsidian links (which exclude # ^ [ ] |).
  function safeName(value, limit = 80) {
    const name = Array.from(String(value || '').replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim())
      .slice(0, limit).join('').replace(/^[.\s]+|[.\s]+$/g, '');
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}_` : name;
  }
  // The post number keeps names unique: many posts share a date and first line.
  function noteName(chat, post) {
    const title = safeName(post.title || firstLine(post.text) || 'Post');
    return `${formatDate(post)} ${title || 'Post'} (${post.ids[0]})`;
  }
  // Obsidian tags allow letters, digits, _ - / and need one non-digit.
  function obsidianTag(tag) {
    const clean = tag.trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_\-/]/gu, '').replace(/^[-/]+|[-/]+$/g, '');
    return /^\d+$/.test(clean) ? `_${clean}` : clean;
  }
  function markdownNote(chat, post, files, { obsidian = false } = {}) {
    // A JSON string is also a valid quoted YAML string.
    const quoted = value => JSON.stringify(String(value));
    const list = values => values.length ? `\n${values.map(value => `  - ${quoted(value)}`).join('\n')}` : ' []';
    const tags = tagsFor(chat, post);
    const title = post.title || firstLine(post.text) || `${chat.name} ${formatDate(post)}`;
    const source = postLink(chat, post);
    const front = [
      `title: ${quoted(title)}`,
      `date: ${formatDate(post)}`,
      `channel: ${quoted(chat.name || '')}`,
      source && `source: ${quoted(source)}`,
      post.forwardedFrom && `forwarded_from: ${quoted(post.forwardedFrom)}`,
      `tags:${list(obsidian ? [...new Set(tags.map(obsidianTag).filter(Boolean))] : tags)}`
    ].filter(Boolean).join('\n');
    const isVisual = file => file.kind !== 'file';
    const embeds = files.map(file => obsidian ? `![[${file.link}]]` : `${isVisual(file) ? '!' : ''}[${file.name.replace(/[[\]]/g, '')}](<${file.link}>)`);
    const links = post.links.filter(link => !post.text.includes(link)).map(link => `- <${link}>`);
    return `---\n${front}\n---\n\n${[post.text, links.join('\n'), embeds.join('\n\n')].filter(Boolean).join('\n\n')}\n`;
  }

  // --- Notion --------------------------------------------------------------
  // Notion takes at most 2000 characters per text and 100 blocks per request.
  function chunks(text, size = 1900) {
    const parts = [];
    let rest = text;
    while (rest.length > size) {
      let cut = rest.lastIndexOf('\n', size);
      if (cut < size / 2) cut = rest.lastIndexOf(' ', size);
      if (cut < size / 2) cut = /[\uD800-\uDBFF]/.test(rest[size - 1]) ? size - 1 : size;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut).replace(/^[\n ]/, '');
    }
    if (rest) parts.push(rest);
    return parts;
  }
  const richText = content => [{ type: 'text', text: { content } }];
  function notionPage(chat, post, target) {
    const title = post.title || firstLine(post.text) || `${chat.name} ${formatDate(post)}`;
    const source = postLink(chat, post);
    const paragraph = text => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(text) } });
    const info = [
      post.forwardedFrom && `Forwarded from: ${post.forwardedFrom}`,
      `Telegram: ${source || chat.name} (${formatDate(post)})`,
      !target.tags && tagsFor(chat, post).length && `Tags: ${tagsFor(chat, post).join(', ')}`,
      post.media.length && `Files in the post: ${post.media.length} (kept on your computer)`
    ].filter(Boolean).join('\n');
    const children = [
      ...chunks(post.text).map(paragraph),
      ...post.links.map(url => ({ object: 'block', type: 'bookmark', bookmark: { url } }))
    ].slice(0, 90);
    const properties = { [target.title || 'title']: { title: richText(title.slice(0, 1900)) } };
    if (target.tags) properties[target.tags] = { multi_select: [...new Set(tagsFor(chat, post).map(tag => tag.replace(/,/g, ' ').slice(0, 100)))].map(name => ({ name })) };
    if (target.url && (post.links[0] || source)) properties[target.url] = { url: post.links[0] || source };
    if (target.date) properties[target.date] = { date: { start: formatDate(post) } };
    return { parent: target.parent, properties, children: [...children, ...chunks(info).map(paragraph)] };
  }
  // The id is the last 32 hex digits of a Notion page or database address.
  function notionId(address) {
    const path = String(address || '').trim().split(/[?#]/)[0].replace(/-/g, '');
    return path.match(/[0-9a-f]{32}(?=\/?$)/i)?.[0] || '';
  }

  const api = { readChats, buildPosts, postLink, eagleItems, eagleBookmarks, karakeepBookmarks, safeName, noteName, markdownNote, notionPage, notionId, chunks, firstLine, formatDate, defaultTags, edited };
  // Always publish to the page: Eagle plugin pages also define a Node-style
  // `module`, so an either/or check would hide the API from app.js.
  root.TelegramSorterCore = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
