// Runs before the page. Exposes window.platform, the only way the page reaches files, keys or the network.
const { contextBridge, ipcRenderer } = require('electron');

// Storage is loaded once, kept in memory (so get/set stay synchronous like localStorage) and written through to a file by the main process.
const data = ipcRenderer.sendSync('store:load') || {};
ipcRenderer.on('store:changed', (_e, k, v) => { if (v === undefined) delete data[k]; else data[k] = v; });
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

contextBridge.exposeInMainWorld('platform', {
  name: 'desktop',
  titlebar: process.platform === 'win32',
  store: {
    get(k, d) { return k in data && data[k] !== null ? clone(data[k]) : d; },
    set(k, v) {
      const c = clone(v);
      if (c === undefined) delete data[k]; else data[k] = c;
      ipcRenderer.send('store:set', k, c);
    },
  },
  keys: {
    get() { return ipcRenderer.sendSync('keys:get'); },
    set(k) { return ipcRenderer.sendSync('keys:set', { id: k.id, secret: k.secret }); },
    getSlot(s) { return ipcRenderer.sendSync('keys:getSlot', String(s)); },
    setSlot(s, k) { return ipcRenderer.sendSync('keys:setSlot', String(s), k ? { id: k.id, secret: k.secret } : null); },
  },
  openDocs() { ipcRenderer.send('docs:open'); },
  openSentinel() { return ipcRenderer.invoke('sentinel:open'); },
  update: {
    get() { return ipcRenderer.invoke('update:get'); },
    check() { return ipcRenderer.invoke('update:check'); },
    install() { return ipcRenderer.invoke('update:install'); },
    onState(cb) { ipcRenderer.on('update:state', (_e, u) => cb(u)); },
  },
  openLearn() { ipcRenderer.send('learn:open'); },
  stream: {
    want(list) { ipcRenderer.send('stream:want', list); },
    onTrade(cb) { ipcRenderer.on('stream:trade', (_e, m) => cb(m)); },
    onStatus(cb) { ipcRenderer.on('stream:status', (_e, s) => cb(s)); },
  },
  fetchText(url) { return ipcRenderer.invoke('net:fetchText', String(url)); },
  yahooSummary(sym) { return ipcRenderer.invoke('net:yahooSummary', String(sym)); },
});
