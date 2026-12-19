// EasyDesk desktop shell (Electron). Runs the offline web app as a Windows program
// and keeps an automatic backup of the data in a folder the user can choose.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_ID = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'web', 'app.json'), 'utf8')).app; } catch (e) { return 'hotel'; } })();
const PRODUCT = app.getName() || 'EasyDesk';
let win = null;

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

const cfgFile = () => path.join(app.getPath('userData'), 'easydesk-desktop.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); }
function backupDir(appId) {
  const c = readCfg();
  return (c.folders && c.folders[appId]) || path.join(app.getPath('documents'), PRODUCT + ' Data');
}
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

ipcMain.handle('easydesk:writeBackup', (_e, appId, json) => {
  try {
    const dir = backupDir(appId);
    fs.mkdirSync(path.join(dir, 'daily'), { recursive: true });
    const main = path.join(dir, appId + '-data.json');
    writeAtomic(main, json);
    const day = new Date().toISOString().slice(0, 10);
    writeAtomic(path.join(dir, 'daily', appId + '-' + day + '.json'), json);
    // keep the newest 60 daily copies
    const olds = fs.readdirSync(path.join(dir, 'daily')).filter((f) => f.startsWith(appId + '-')).sort();
    olds.slice(0, Math.max(0, olds.length - 60)).forEach((f) => fs.rmSync(path.join(dir, 'daily', f), { force: true }));
    return { ok: true, path: main };
  } catch (err) { return { ok: false, error: String(err) }; }
});
ipcMain.handle('easydesk:chooseFolder', async (_e, appId) => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where to keep your data backups', defaultPath: backupDir(appId), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  const c = readCfg(); c.folders = c.folders || {}; c.folders[appId] = r.filePaths[0]; writeCfg(c);
  return { ok: true, path: r.filePaths[0] };
});
ipcMain.handle('easydesk:openFolder', (_e, appId) => { const d = backupDir(appId); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 900, minHeight: 600, show: false,
    title: PRODUCT, backgroundColor: '#f4f6fb',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto|upi):/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^(https?|mailto|upi):/i.test(url)) shell.openExternal(url); } });
  win.loadFile(path.join(__dirname, 'web', APP_ID, 'index.html'));
}

const menu = Menu.buildFromTemplate([
  { label: 'File', submenu: [
    { label: 'Open backup folder', click: () => { const d = backupDir(APP_ID); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } },
    { label: 'Print', accelerator: 'CmdOrCtrl+P', click: () => win && win.webContents.print() },
    { type: 'separator' }, { role: 'quit' }] },
  { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  { label: 'Help', submenu: [
    { label: 'About ' + PRODUCT, click: () => dialog.showMessageBox(win, { type: 'info', title: PRODUCT, message: PRODUCT + ' ' + app.getVersion(), detail: 'Free offline business software. Your data stays on this computer.\nBackups: ' + backupDir(APP_ID) }) },
    { label: 'Developer tools', accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() }] }
]);

app.whenReady().then(() => { Menu.setApplicationMenu(menu); createWindow(); });
app.on('window-all-closed', () => app.quit());
