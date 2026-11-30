// Electron main process: window, local file storage, encrypted key storage, direct network access.
const { app, BrowserWindow, ipcMain, protocol, net, shell, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const DEV_URL = process.env.ELECTRON_DEV ? 'http://localhost:5173/' : null;
const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

/* ---------- storage: one JSON file in the user's app-data folder ---------- */
let dataFile, keysFile, data = {}, saveTimer = null;
function loadData() {
  try { data = JSON.parse(fs.readFileSync(dataFile, 'utf8')); } catch (_) { data = {}; }
}
function writeData() {
  saveTimer = null;
  try {
    const tmp = dataFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, dataFile);
  } catch (e) { console.error('could not save data', e); }
}
function queueWrite() { if (!saveTimer) saveTimer = setTimeout(writeData, 250); }

/* ---------- API keys: saved encrypted (Windows DPAPI), else read from .env ---------- */
function parseEnv(text) {
  const out = {};
  String(text).split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  });
  return out;
}
function keysFromEnv() {
  const dirs = [process.cwd(), path.join(__dirname, '..'), path.dirname(process.execPath), app.getPath('userData')];
  for (const d of dirs) {
    try {
      const e = parseEnv(fs.readFileSync(path.join(d, '.env'), 'utf8'));
      if (e.ALPACA_KEY_ID && e.ALPACA_SECRET_KEY) return { id: e.ALPACA_KEY_ID, secret: e.ALPACA_SECRET_KEY };
    } catch (_) { /* try the next folder */ }
  }
  return null;
}
function getKeys() {
  try {
    if (fs.existsSync(keysFile)) {
      const raw = fs.readFileSync(keysFile);
      const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
      const k = JSON.parse(txt);
      if (k && k.id && k.secret) return k;
    }
  } catch (e) { console.error('could not read saved keys', e); }
  return keysFromEnv() || { id: '', secret: '' };
}
function setKeys(k) {
  const txt = JSON.stringify({ id: String(k.id || ''), secret: String(k.secret || '') });
  fs.writeFileSync(keysFile, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt));
}

// Extra paper accounts keep their own keys, one encrypted file each.
const SLOT = /^[a-z0-9]{1,24}$/;
const slotFile = (s) => path.join(path.dirname(keysFile), 'keys-' + s + '.bin');
function getSlot(s) {
  try {
    if (!SLOT.test(s) || !fs.existsSync(slotFile(s))) return null;
    const raw = fs.readFileSync(slotFile(s));
    const k = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8'));
    return k && k.id && k.secret ? k : null;
  } catch (_) { return null; }
}
function setSlot(s, k) {
  if (!SLOT.test(s)) return false;
  if (!k) { try { fs.unlinkSync(slotFile(s)); } catch (_) { /* already gone */ } return true; }
  const txt = JSON.stringify({ id: String(k.id || ''), secret: String(k.secret || '') });
  fs.writeFileSync(slotFile(s), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt));
  return true;
}

/* ---------- Shared live stream ---------- */
const stream = require('./stream').create({
  ipcMain,
  getKeys: () => getKeys(),
  send: (wc, ch, payload) => { try { if (!wc.isDestroyed()) wc.send(ch, payload); } catch (_) { /* window closing */ } },
});

/* ---------- IPC ---------- */
ipcMain.on('store:load', (e) => { e.returnValue = data; });
ipcMain.on('store:set', (e, k, v) => {
  if (typeof k !== 'string') return;
  if (v === undefined) delete data[k]; else data[k] = v;
  if (k === 'sm.acct') { if (saveTimer) clearTimeout(saveTimer); writeData(); } // last-used account is saved at once, even if the app is force-closed
  else queueWrite();
  BrowserWindow.getAllWindows().forEach((w) => { if (w.webContents !== e.sender) w.webContents.send('store:changed', k, v); });
});
ipcMain.on('keys:get', (e) => { e.returnValue = getKeys(); });
ipcMain.on('keys:set', (e, k) => {
  try { setKeys(k); e.returnValue = true; stream.restart(); } catch (err) { console.error(err); e.returnValue = false; }
});
ipcMain.on('keys:getSlot', (e, s) => { e.returnValue = getSlot(String(s)); });
ipcMain.on('keys:setSlot', (e, s, k) => { try { e.returnValue = setSlot(String(s), k); } catch (err) { console.error(err); e.returnValue = false; } });
// Direct fetch with no CORS rules, so news feeds need no proxy. http(s) only.
ipcMain.handle('net:fetchText', async (_e, url) => {
  const u = new URL(String(url));
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) addresses can be fetched.');
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 StockMonitor' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.text();
});

/* ---------- windows ---------- */
const PREFS = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' };
// Window / taskbar icon (the installed .exe icon comes from build/icon.ico, set up by electron-builder).
const ICON = path.join(__dirname, 'icon.png');

function createWindow() {
  const b = data['win.bounds'] || {};
  const win = new BrowserWindow({
    width: b.width || 1500, height: b.height || 950, x: b.x, y: b.y,
    backgroundColor: '#000000', autoHideMenuBar: true, title: 'SuperTrade', icon: ICON,
    webPreferences: PREFS,
  });
  if (b.max) win.maximize();
  win.on('close', () => {
    if (win.isDestroyed()) return;
    data['win.bounds'] = { ...win.getNormalBounds(), max: win.isMaximized() };
    queueWrite();
  });
  win.loadURL(DEV_URL || 'app://local/index.html');
}

// "Open in a new window" (window.open) stays inside the app; every other link opens in the default browser.
// Applies to every window, and the documentation window is a single one that gets focused instead of duplicated.
let docsWin = null;
app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'window') return;
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('app://') || (DEV_URL && url.startsWith(DEV_URL))) {
      const docs = /docs\.html/.test(url);
      if (docs && docsWin && !docsWin.isDestroyed()) {
        if (docsWin.isMinimized()) docsWin.restore();
        docsWin.show(); docsWin.focus();
        return { action: 'deny' };
      }
      return { action: 'allow', overrideBrowserWindowOptions: { width: docs ? 980 : 1500, height: docs ? 900 : 950, autoHideMenuBar: true, backgroundColor: '#000000', webPreferences: PREFS } };
    }
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Zoom keys: Electron's built-in "zoom in" needs Ctrl+Shift+= on most keyboards, so Ctrl+= (and Ctrl+numpad +) did nothing
  // once the page was zoomed out. Handle Ctrl/Cmd with + = - 0 ourselves, in every window.
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
    const k = input.key;
    let z = null;
    if (k === '=' || k === '+') z = Math.min(5, wc.getZoomLevel() + 0.5);
    else if (k === '-' || k === '_') z = Math.max(-5, wc.getZoomLevel() - 0.5);
    else if (k === '0') z = 0;
    if (z === null) return;
    e.preventDefault();
    wc.setZoomLevel(z);
  });
  wc.on('did-create-window', (w, { url }) => {
    if (/docs\.html/.test(url)) { docsWin = w; w.on('closed', () => { if (docsWin === w) docsWin = null; }); }
  });
});

// One documentation window: opening it again closes the old one and opens a fresh one.
ipcMain.on('docs:open', () => {
  if (docsWin && !docsWin.isDestroyed()) docsWin.destroy();
  docsWin = new BrowserWindow({ width: 980, height: 900, autoHideMenuBar: true, backgroundColor: '#000000', icon: ICON, title: 'SuperTrade documentation', webPreferences: PREFS });
  const w = docsWin;
  w.on('closed', () => { if (docsWin === w) docsWin = null; });
  w.loadURL((DEV_URL ? DEV_URL.replace(/\/?$/, '/') : 'app://local/') + 'docs.html');
});

// One Learning window, same behaviour as the docs window.
let learnWin = null;
ipcMain.on('learn:open', () => {
  if (learnWin && !learnWin.isDestroyed()) learnWin.destroy();
  learnWin = new BrowserWindow({ width: 980, height: 900, autoHideMenuBar: true, backgroundColor: '#000000', icon: ICON, title: 'SuperTrade: Learning', webPreferences: PREFS });
  const w = learnWin;
  w.on('closed', () => { if (learnWin === w) learnWin = null; });
  w.loadURL((DEV_URL ? DEV_URL.replace(/\/?$/, '/') : 'app://local/') + 'learn.html');
});

// The installed app used to be called "Stock Monitor", so its saved data and keys live in that folder.
// Keep using it after the rename (a different name would start with no settings, ledger or keys).
if (app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Stock Monitor'));

app.whenReady().then(() => {
  dataFile = path.join(app.getPath('userData'), 'store.json');
  keysFile = path.join(app.getPath('userData'), 'keys.bin');
  loadData();
  // Serve the built web app from dist/ over app:// so it behaves like a normal site (stable origin, fetch and modules work).
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(DIST, p));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', () => { stream.shutdown(); if (saveTimer) { clearTimeout(saveTimer); writeData(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
