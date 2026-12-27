// Opens the plugin window as Eagle does: Node available in the page, and an
// `eagle` object with the few calls the plugin uses.
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1040, height: 760, useContentSize: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, preload: path.join(__dirname, 'e2e-preload.js') }
  });
  window.loadFile(path.join(__dirname, '..', 'index.html'));
});
app.on('window-all-closed', () => app.quit());
