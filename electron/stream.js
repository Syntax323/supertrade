// One shared Alpaca trade stream for the whole app. Every window says which symbols it is showing;
// this module holds a single websocket for all of them and routes each trade to the windows that asked.
const URL_ = process.env.ALPACA_STREAM_URL || 'wss://stream.data.alpaca.markets/v2/iex';
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const MAX_SYMS = 60;

function create({ ipcMain, getKeys, send }) {
  // webContents id -> { wc, syms:Set }
  const wins = new Map();
  let ws = null, authed = false, stopped = false, err = '', tries = 0, timer = 0, idle = 0;
  let subd = new Set();

  const union = () => { const u = new Set(); wins.forEach((w) => w.syms.forEach((s) => u.add(s))); return u; };
  const status = () => ({ ok: authed, err, stop: stopped });
  const pushStatus = () => wins.forEach((w) => send(w.wc, 'stream:status', status()));

  function sync() {
    if (!authed || !ws) return;
    const want = union();
    const add = [...want].filter((s) => !subd.has(s)), del = [...subd].filter((s) => !want.has(s));
    if (del.length) ws.send(JSON.stringify({ action: 'unsubscribe', trades: del }));
    if (add.length) ws.send(JSON.stringify({ action: 'subscribe', trades: add }));
    subd = want;
  }

  function close() {
    clearTimeout(timer); timer = 0;
    if (ws) { const w = ws; ws = null; w.onclose = null; try { w.close(); } catch (_) { /* already closed */ } }
    authed = false; subd = new Set();
  }

  function connect() {
    if (ws || stopped || !union().size) return;
    const k = getKeys();
    if (!k.id || !k.secret) { err = 'Add your Alpaca keys to see live trades'; pushStatus(); return; }
    let sock;
    try { sock = new WebSocket(URL_); } catch (e) { err = 'Live stream unavailable'; pushStatus(); return; }
    ws = sock; authed = false;
    sock.onmessage = (ev) => {
      let arr; try { arr = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch (_) { return; }
      for (const m of arr) {
        if (m.T === 'success' && m.msg === 'connected') sock.send(JSON.stringify({ action: 'auth', key: k.id, secret: k.secret }));
        else if (m.T === 'success' && m.msg === 'authenticated') { authed = true; err = ''; tries = 0; subd = new Set(); sync(); pushStatus(); }
        else if (m.T === 'error') {
          err = m.code === 406 ? 'Another live connection is already open' : (m.code === 401 || m.code === 402) ? 'Live stream rejected your keys' : (m.msg || 'Live stream error');
          if (m.code === 401 || m.code === 402) stopped = true;
          pushStatus();
        } else if (m.T === 't') {
          wins.forEach((w) => { if (w.syms.has(m.S)) send(w.wc, 'stream:trade', m); });
        }
      }
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null; authed = false; subd = new Set(); if (!err) err = 'Live stream disconnected'; pushStatus();
      if (!stopped && union().size) timer = setTimeout(connect, Math.min(30000, 2000 * 2 ** Math.min(tries++, 4)));
    };
    sock.onerror = () => { /* onclose follows */ };
  }

  function want(wc, list) {
    const syms = new Set((Array.isArray(list) ? list : []).map((s) => String(s).toUpperCase()).filter((s) => SYM.test(s)).slice(0, MAX_SYMS));
    const fresh = !wins.has(wc.id);
    if (fresh) {
      wc.once('destroyed', () => drop(wc.id));
      wins.set(wc.id, { wc, syms });
    } else wins.get(wc.id).syms = syms;
    if (fresh) send(wc, 'stream:status', status());
    clearTimeout(idle); idle = 0;
    if (!union().size) { idle = setTimeout(() => { if (!union().size) { close(); err = ''; } }, 5000); return; }
    if (ws) sync(); else if (!timer) connect();
  }
  function drop(id) {
    wins.delete(id);
    if (!union().size) { clearTimeout(idle); idle = setTimeout(() => { if (!union().size) close(); }, 5000); } else sync();
  }
  function restart() { close(); stopped = false; err = ''; tries = 0; wins.forEach((w) => send(w.wc, 'stream:status', status())); connect(); }
  function shutdown() { clearTimeout(idle); close(); }

  ipcMain.on('stream:want', (e, list) => want(e.sender, list));
  return { restart, shutdown, _state: () => ({ wins: wins.size, open: !!ws, authed, subd: [...subd] }) };
}
module.exports = { create };
