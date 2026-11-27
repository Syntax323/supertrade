// Browser platform: everything lives in localStorage and the page talks to Alpaca directly.
// Only the pieces the desktop app overrides are listed here; app.js falls back to its own
// localStorage store and free CORS proxies when a piece is missing.
export default {
  name: 'web',
};
