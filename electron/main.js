// Electron main process: window, local file storage, encrypted key storage, direct network access.
const { app, BrowserWindow, ipcMain, protocol, net, shell, safeStorage, dialog } = require('electron');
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
// Keys are decrypted once at start-up (safeStorage's async API) and kept in memory, so reading them stays synchronous.
const KC = { main: null, slots: {} };
let encOk = null, wq = Promise.resolve(), wqN = 0, quitting = false;
async function encAvail() {
  if (encOk === null) { try { encOk = await safeStorage.isAsyncEncryptionAvailable(); } catch (_) { encOk = false; } }
  return encOk;
}
function writeSecret(file, txt) {
  wqN++;
  wq = wq.then(async () => {
    fs.writeFileSync(file, (await encAvail()) ? await safeStorage.encryptStringAsync(txt) : Buffer.from(txt));
  }).catch((e) => console.error('could not save keys', e)).finally(() => { wqN--; });
  return wq;
}
async function readSecret(file) {
  const raw = fs.readFileSync(file);
  if (!(await encAvail())) return raw.toString('utf8');
  const r = await safeStorage.decryptStringAsync(raw);
  if (r.shouldReEncrypt) writeSecret(file, r.result);
  return r.result;
}
async function loadKeys() {
  try {
    if (fs.existsSync(keysFile)) {
      const k = JSON.parse(await readSecret(keysFile));
      if (k && k.id && k.secret) KC.main = k;
    }
  } catch (e) { console.error('could not read saved keys', e); }
  try {
    const dir = path.dirname(keysFile);
    for (const f of fs.readdirSync(dir)) {
      const m = /^keys-([a-z0-9]{1,24})\.bin$/.exec(f);
      if (!m) continue;
      try { const k = JSON.parse(await readSecret(path.join(dir, f))); if (k && k.id && k.secret) KC.slots[m[1]] = k; } catch (_) { /* unreadable slot */ }
    }
  } catch (_) { /* no folder yet */ }
}
function getKeys() { return KC.main || keysFromEnv() || { id: '', secret: '' }; }
function setKeys(k) {
  const o = { id: String(k.id || ''), secret: String(k.secret || '') };
  KC.main = o.id && o.secret ? o : null;
  writeSecret(keysFile, JSON.stringify(o));
}

// Extra paper accounts keep their own keys, one encrypted file each.
const SLOT = /^[a-z0-9]{1,24}$/;
const slotFile = (s) => path.join(path.dirname(keysFile), 'keys-' + s + '.bin');
function getSlot(s) { return SLOT.test(s) ? KC.slots[s] || null : null; }
function setSlot(s, k) {
  if (!SLOT.test(s)) return false;
  if (!k) { delete KC.slots[s]; try { fs.unlinkSync(slotFile(s)); } catch (_) { /* already gone */ } return true; }
  const o = { id: String(k.id || ''), secret: String(k.secret || '') };
  if (o.id && o.secret) KC.slots[s] = o; else delete KC.slots[s];
  writeSecret(slotFile(s), JSON.stringify(o));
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
const YUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// Direct fetch with no CORS rules, so news feeds need no proxy. http(s) only.
ipcMain.handle('net:fetchText', async (_e, url) => {
  const u = new URL(String(url));
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) addresses can be fetched.');
  // SEC EDGAR asks every client to say who it is; the optional contact email comes from the menu.
  const sec = /(^|\.)sec\.gov$/i.test(u.hostname);
  const mail = String(data['sm.secmail'] || '').slice(0, 80);
  // Nasdaq's calendar API only answers browser-like requests.
  const nq = /(^|\.)nasdaq\.com$/i.test(u.hostname);
  const ua = sec ? 'SuperTrade personal research app' + (mail ? ' ' + mail : '') : nq ? YUA : 'Mozilla/5.0 StockMonitor';
  const hdr = { 'User-Agent': ua, Accept: sec ? 'application/json' : nq ? 'application/json, text/plain, */*' : '*/*' };
  if (nq) { hdr.Origin = 'https://www.nasdaq.com'; hdr.Referer = 'https://www.nasdaq.com/'; hdr['Accept-Language'] = 'en-US,en;q=0.9'; }
  const r = await fetch(u, { headers: hdr, signal: AbortSignal.timeout(sec ? 30000 : nq ? 20000 : 12000) });
  if (!r.ok) throw new Error((sec ? 'SEC EDGAR' : 'HTTP') + ' replied ' + r.status + (sec && (r.status === 403 || r.status === 429) ? '. It may want a contact email in the menu, or be rate limiting.' : ''));
  return await r.text();
});

// Yahoo Finance quoteSummary needs a session cookie and a "crumb" token. Both are fetched here and kept for an hour.
let yf = { cookie: '', crumb: '', t: 0 };
async function yfAuth(force) {
  if (!force && yf.crumb && Date.now() - yf.t < 3600e3) return;
  const r1 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': YUA }, redirect: 'manual', signal: AbortSignal.timeout(12000) });
  const cookie = (r1.headers.getSetCookie ? r1.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Yahoo did not give a session cookie');
  const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': YUA, Cookie: cookie }, signal: AbortSignal.timeout(12000) });
  const crumb = (await r2.text()).trim();
  if (!r2.ok || !crumb || /[<\s]/.test(crumb)) throw new Error('Yahoo refused the token request (HTTP ' + r2.status + ')');
  yf = { cookie, crumb, t: Date.now() };
}
ipcMain.handle('net:yahooSummary', async (_e, sym) => {
  sym = String(sym).toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) throw new Error('Bad symbol');
  const mods = 'financialData,recommendationTrend,upgradeDowngradeHistory,earningsHistory,assetProfile,defaultKeyStatistics,summaryDetail';
  for (let i = 0; i < 2; i++) {
    await yfAuth(i > 0);
    const u = 'https://query1.finance.yahoo.com/v10/finance/quoteSummary/' + encodeURIComponent(sym) + '?modules=' + mods + '&crumb=' + encodeURIComponent(yf.crumb);
    const r = await fetch(u, { headers: { 'User-Agent': YUA, Cookie: yf.cookie }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 403) { yf.t = 0; continue; }
    if (r.status === 404) throw new Error('Yahoo has no data for ' + sym);
    if (!r.ok) throw new Error('Yahoo replied ' + r.status);
    const j = await r.json();
    const res = j.quoteSummary && j.quoteSummary.result;
    if (!res || !res[0]) throw new Error('Yahoo has no data for ' + sym);
    return res[0];
  }
  throw new Error('Yahoo rejected the request');
});

/* ---------- windows ---------- */
const PREFS = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' };
// Window / taskbar icon (the installed .exe icon comes from build/icon.ico, set up by electron-builder).
const ICON = path.join(__dirname, 'icon.png');
// On Windows the page draws its own title bar (the tabs); Windows still draws the minimize / maximize / close buttons over it.
const TB_H = 40;
const TITLEBAR = process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#1c1c1c', symbolColor: '#e8e8e8', height: TB_H } } : {};

function createWindow() {
  const b = data['win.bounds'] || {};
  const win = new BrowserWindow({
    width: b.width || 1500, height: b.height || 950, x: b.x, y: b.y,
    backgroundColor: '#000000', autoHideMenuBar: true, title: 'SuperTrade', icon: ICON,
    ...TITLEBAR,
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
      return { action: 'allow', overrideBrowserWindowOptions: { width: docs ? 980 : 1500, height: docs ? 900 : 950, autoHideMenuBar: true, backgroundColor: '#000000', ...(docs ? {} : TITLEBAR), webPreferences: PREFS } };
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
    // keep the window buttons the same height as the page's top bar when the page is zoomed
    try { const w = BrowserWindow.fromWebContents(wc); if (w && process.platform === 'win32' && w.setTitleBarOverlay && !/docs|learn/.test(wc.getURL())) w.setTitleBarOverlay({ height: Math.max(24, Math.round(TB_H * Math.pow(1.2, z))) }); } catch (_) {}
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

/* ---------- auto-update from GitHub releases (installed app only) ---------- */
const UP = { state: 'idle', version: null, pct: 0, err: null, current: app.getVersion() };
let autoUpdater = null;
function upSend() { for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send('update:state', UP); } catch (_) {} } }
function upSet(patch) { Object.assign(UP, patch); upSend(); }
function upCheck() {
  if (!autoUpdater || UP.state === 'checking' || UP.state === 'downloading' || UP.state === 'ready') return;
  upSet({ state: 'checking', err: null });
  autoUpdater.checkForUpdates().catch(e => upSet({ state: 'error', err: String((e && e.message) || e).split('\n')[0].slice(0, 160) }));
}
function initUpdater() {
  if (!app.isPackaged) { UP.state = 'dev'; return; }
  if (process.env.PORTABLE_EXECUTABLE_DIR) { UP.state = 'portable'; return; } // the portable exe cannot replace itself
  try { ({ autoUpdater } = require('electron-updater')); } catch (e) { UP.state = 'unavailable'; return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // a downloaded update also installs when the app is closed
  autoUpdater.on('update-available', i => upSet({ state: 'downloading', version: i.version, pct: 0 }));
  autoUpdater.on('update-not-available', () => upSet({ state: 'current' }));
  autoUpdater.on('download-progress', p => upSet({ state: 'downloading', pct: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', i => upSet({ state: 'ready', version: i.version, pct: 100 }));
  autoUpdater.on('error', e => upSet({ state: 'error', err: String((e && e.message) || e).split('\n')[0].slice(0, 160) }));
  setTimeout(upCheck, 8000); // let the window open first
  setInterval(upCheck, 6 * 3600 * 1000);
}
ipcMain.handle('update:get', () => UP);
ipcMain.handle('update:check', () => { upCheck(); return UP; });
ipcMain.handle('update:install', () => { if (autoUpdater && UP.state === 'ready') autoUpdater.quitAndInstall(true, true); });

// Sentinel (the separate Ethereum wallet app), published as a GitHub release by its own repository.
const SENTINEL_URL = 'https://github.com/Syntax323/Sentinel/releases/latest/download/';
function sentinelDirs() {
  // The per-user folder comes first: app updates replace the install folder, which would wipe a Sentinel saved there.
  return [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Sentinel'),
    path.join(path.dirname(process.execPath), 'Sentinel'),
  ].filter(Boolean);
}
// Downloads sentinel.exe and checks it against the published sha256 file; keeps nothing if the check fails.
// Tries each folder in turn (the install folder may not be writable). Returns the exe path, or throws.
async function installSentinel(dirs) {
  const crypto = require('crypto');
  const get = async (name) => {
    const r = await net.fetch(SENTINEL_URL + name);
    if (!r.ok) throw new Error('GitHub answered ' + r.status + ' for ' + name);
    return Buffer.from(await r.arrayBuffer());
  };
  const exe = await get('sentinel.exe');
  const want = (await get('sentinel.exe.sha256')).toString('utf8').trim().split(/\s+/)[0].toLowerCase();
  const have = crypto.createHash('sha256').update(exe).digest('hex');
  if (!/^[0-9a-f]{64}$/.test(want) || want !== have) throw new Error('The download did not match its published checksum, so it was discarded.');
  let lastErr = null;
  for (const d of dirs) {
    try {
      fs.mkdirSync(d, { recursive: true });
      const f = path.join(d, 'sentinel.exe'), tmp = f + '.part';
      fs.writeFileSync(tmp, exe);
      fs.renameSync(tmp, f);
      return f;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('No folder to save it in.');
}

// Looks for Sentinel in the usual places; if it is missing, offers to download it from GitHub or locate it.
ipcMain.handle('sentinel:open', async () => {
  const exe = 'sentinel.exe';
  const saved = data['sm.sentinelPath'];
  const cands = [
    saved,
    ...sentinelDirs().map(d => path.join(d, exe)),
    path.join(app.getAppPath(), '..', 'Sentinel', 'target', 'release', exe),
    path.join(app.getAppPath(), '..', '..', 'Sentinel', 'target', 'release', exe),
  ].filter(Boolean);
  let found = cands.find(p => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } });
  if (!found) {
    const c = await dialog.showMessageBox({ type: 'question', title: 'Sentinel', message: 'Sentinel is not installed.',
      detail: 'Download it from GitHub (checked against its published checksum), or point to a sentinel.exe you already have.',
      buttons: ['Download from GitHub', 'Locate sentinel.exe...', 'Cancel'], defaultId: 0, cancelId: 2 });
    if (c.response === 2) return { canceled: true };
    if (c.response === 0) {
      try { found = await installSentinel(sentinelDirs()); }
      catch (e) { return { err: 'Could not download Sentinel: ' + e.message }; }
    } else {
      const r = await dialog.showOpenDialog({ title: 'Find Sentinel (sentinel.exe)', properties: ['openFile'], filters: [{ name: 'Sentinel', extensions: ['exe'] }] });
      if (r.canceled || !r.filePaths[0]) return { canceled: true };
      found = r.filePaths[0];
    }
  }
  if (found !== saved) { data['sm.sentinelPath'] = found; queueWrite(); }
  try {
    const { spawn } = require('child_process');
    const c = spawn(found, [], { detached: true, stdio: 'ignore', cwd: path.dirname(found) });
    c.on('error', () => {});
    c.unref();
    return { ok: true };
  } catch (e) { return { err: 'Could not start Sentinel: ' + e.message }; }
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

app.whenReady().then(async () => {
  // Run by the installer when "Also install Sentinel" is ticked: download it next to this app, then exit.
  if (process.argv.includes('--install-sentinel')) {
    try { await installSentinel([sentinelDirs()[0]]); app.exit(0); }
    catch (e) { console.error(e.message); app.exit(1); }
    return;
  }
  dataFile = path.join(app.getPath('userData'), 'store.json');
  keysFile = path.join(app.getPath('userData'), 'keys.bin');
  loadData();
  await loadKeys();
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
  initUpdater();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', (e) => {
  if (wqN > 0 && !quitting) { quitting = true; e.preventDefault(); wq.finally(() => app.quit()); return; } // let a pending key save finish
  stream.shutdown(); if (saveTimer) { clearTimeout(saveTimer); writeData(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
