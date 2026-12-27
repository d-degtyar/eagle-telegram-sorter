window.nextFolder = '';
window.bookmarks = [];
window.opened = [];
window.eagle = {
  app: { theme: process.env.EAGLE_THEME || 'LIGHT' },
  dialog: { showOpenDialog: async () => ({ canceled: !window.nextFolder, filePaths: [window.nextFolder] }) },
  shell: { openExternal: async url => { window.opened.push(url); }, openPath: async file => { window.opened.push(file); } },
  item: { addBookmark: async (url, options) => { window.bookmarks.push({ url, ...options }); return 'B1'; } },
  onThemeChanged() {},
  onPluginBeforeExit() {},
  onPluginCreate: callback => window.addEventListener('load', () => callback({}))
};
