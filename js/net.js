// JSON requests through Node's http/https, available in Eagle plugins. Unlike
// the page's fetch(), these are not blocked by CORS, so the plugin can reach
// Eagle's local API, a Karakeep server on a NAS, and Notion.
(function (root) {
  const http = require('http');
  const https = require('https');

  function requestJson(address, { method = 'GET', headers = {}, body, insecure = false, timeout = 20000 } = {}) {
    return new Promise((resolve, reject) => {
      let url;
      try { url = new URL(address); } catch { reject(new Error(`Invalid address: ${address}`)); return; }
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const client = url.protocol === 'https:' ? https : http;
      // request(options, callback): the only form older Node versions (as
      // bundled in some Eagle releases) accept; request(url, options, …) fails there.
      const request = client.request({
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method,
        headers: { Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers },
        // A NAS often serves HTTPS with a self-signed certificate.
        ...(url.protocol === 'https:' && insecure ? { rejectUnauthorized: false } : {}),
        timeout
      }, response => {
        const chunks = [];
        // Without this, a connection cut halfway would never settle.
        response.on('aborted', () => reject(new Error(`The connection to ${url.hostname} was cut. Try again.`)));
        response.on('error', error => reject(new Error(friendly(error, url, method))));
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
          resolve({ status: response.statusCode, headers: response.headers, json, text });
        });
      });
      request.on('timeout', () => request.destroy(Object.assign(new Error('No answer (timed out)'), { code: 'ETIMEDOUT' })));
      request.on('error', error => reject(Object.assign(new Error(friendly(error, url, method)), { code: error.code })));
      if (payload) request.write(payload);
      request.end();
    });
  }

  function friendly(error, url, method) {
    const where = `${url.hostname}${url.port ? `:${url.port}` : ''}`;
    // The server may still have finished the request, so say so.
    if (method === 'POST' && /timed out/i.test(error.message)) {
      return `${url.port === '41595' ? 'Eagle' : where} took too long to answer. The post may have been saved: check there before sending it again.`;
    }
    if (/ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ETIMEDOUT|timed out/i.test(`${error.code} ${error.message}`)) {
      return url.port === '41595' ? 'Eagle is not reachable. Keep Eagle open.' : `Nothing answers at ${where}. Check the address and that the server is on.`;
    }
    if (/self[- ]signed|certificate|UNABLE_TO_VERIFY|CERT_/i.test(`${error.code} ${error.message}`)) {
      return `${where} uses a certificate this computer does not trust. Tick "Allow a self-signed HTTPS certificate" in Settings.`;
    }
    return error.message;
  }

  // Eagle's local Web API, the same one the Chrome extension uses.
  // Newer Node versions may resolve localhost to ::1, where Eagle does not
  // listen, so a refused connection is tried again on 127.0.0.1.
  const EAGLE = ['http://localhost:41595', 'http://127.0.0.1:41595'];
  async function eagleCall(path, body) {
    // Eagle copies the file before it answers; a large video needs time.
    const options = body === undefined ? {} : { method: 'POST', body, timeout: 120000 };
    const response = await requestJson(EAGLE[0] + path, options).catch(error => {
      if (error.code !== 'ECONNREFUSED') throw error;
      return requestJson(EAGLE[1] + path, options);
    });
    if (response.status !== 200 || response.json?.status !== 'success') {
      throw new Error(response.json?.message || `Eagle answered HTTP ${response.status}`);
    }
    return response.json.data;
  }

  const eagle = {
    folders: () => eagleCall('/api/folder/list'),
    createFolder: name => eagleCall('/api/folder/create', { folderName: name }),
    addFromPath: item => eagleCall('/api/item/addFromPath', item)
  };

  // Karakeep REST API: /api/v1 with a Bearer API key from its settings.
  function karakeep(settings) {
    const base = String(settings.url || '').trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
    const call = async (path, options = {}) => {
      if (!base) throw new Error('Set the Karakeep address in Settings.');
      if (!settings.apiKey) throw new Error('Set the Karakeep API key in Settings.');
      const response = await requestJson(`${base}/api/v1${path}`, {
        ...options, insecure: settings.insecure, headers: { Authorization: `Bearer ${settings.apiKey}` }
      });
      if (response.status === 401 || response.status === 403) throw new Error('Karakeep refused the API key.');
      return response;
    };
    return {
      async test() {
        const response = await call('/users/me');
        if (response.status !== 200) throw new Error(`Karakeep answered HTTP ${response.status}`);
        return response.json?.name || response.json?.email || 'connected';
      },
      async addBookmark(body, tags) {
        let response = await call('/bookmarks', { method: 'POST', body });
        // Older Karakeep versions do not accept createdAt; retry without it.
        if (response.status === 400 && body.createdAt) {
          const { createdAt, ...rest } = body;
          response = await call('/bookmarks', { method: 'POST', body: rest });
        }
        if (response.status !== 200 && response.status !== 201) {
          throw new Error(response.json?.message || response.json?.error || `Karakeep answered HTTP ${response.status}`);
        }
        const id = response.json?.id;
        // The bookmark exists by now. A tag failure is reported, not thrown:
        // sending the post again would add a second copy.
        let tagsFailed = false;
        if (id && tags.length) {
          try {
            const tagged = await call(`/bookmarks/${id}/tags`, { method: 'POST', body: { tags: tags.map(tagName => ({ tagName })) } });
            tagsFailed = tagged.status >= 300;
          } catch { tagsFailed = true; }
        }
        return { id, tagsFailed, alreadyExists: Boolean(response.json?.alreadyExists) };
      }
    };
  }

  // Notion REST API with an internal integration token. The target is a page
  // (each post becomes a subpage) or a database (each post becomes a row).
  function notion(settings, base = 'https://api.notion.com') {
    const call = async (path, options = {}, attempt = 0) => {
      if (!settings.token) throw new Error('Set the Notion token in Settings.');
      const response = await requestJson(`${base}/v1${path}`, {
        ...options, headers: { Authorization: `Bearer ${settings.token}`, 'Notion-Version': '2026-03-11' }
      });
      if (response.status === 401) throw new Error('Notion refused the token.');
      // Refused for speed, so nothing was saved: wait as asked and repeat.
      if ((response.status === 429 || response.status === 529) && attempt < 3) {
        const seconds = Math.min(Number(response.headers['retry-after']) || 2 ** attempt, 60);
        await new Promise(resolve => setTimeout(resolve, seconds * 1000));
        return call(path, options, attempt + 1);
      }
      return response;
    };
    const problem = response => new Error(response.json?.message ? `Notion: ${response.json.message}` : `Notion answered HTTP ${response.status}`);
    return {
      async target() {
        const id = root.TelegramSorterCore.notionId(settings.page);
        if (!id) throw new Error('Paste the link of a Notion page or database in Settings.');
        const page = await call(`/pages/${id}`);
        if (page.status === 200) return { kind: 'page', parent: { type: 'page_id', page_id: id } };
        const database = await call(`/databases/${id}`);
        if (database.status === 404) throw new Error('Notion cannot see that page. In Notion open it → ••• → Connections, and add your integration.');
        const source = database.json?.data_sources?.[0]?.id;
        if (database.status !== 200 || !source) throw problem(database);
        const schema = await call(`/data_sources/${source}`);
        if (schema.status !== 200) throw problem(schema);
        const columns = Object.entries(schema.json?.properties || {});
        const find = (type, name) => columns.find(([key, value]) => value.type === type && (!name || name.test(key)))?.[0];
        return {
          kind: 'database',
          parent: { type: 'data_source_id', data_source_id: source },
          title: find('title'), tags: find('multi_select', /^tags?$/i), url: find('url', /^(url|link|source)$/i), date: find('date', /^date$/i)
        };
      },
      async createPage(body) {
        const response = await call('/pages', { method: 'POST', body, timeout: 60000 });
        if (response.status !== 200) throw problem(response);
        return response.json?.id;
      }
    };
  }

  root.TelegramSorterNet = { requestJson, eagle, karakeep, notion };
  if (typeof module === 'object' && module && module.exports) module.exports = root.TelegramSorterNet;
})(globalThis);
