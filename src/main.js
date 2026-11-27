import web from './platform/web.js';

// Desktop: the Electron preload has already defined window.platform. Web: use the browser version.
if (!window.platform) window.platform = web;

// app.js is the app itself. It is a classic script (not a module) so its top-level names stay global,
// and it must run after window.platform exists.
const s = document.createElement('script');
s.src = import.meta.env.BASE_URL + 'app.js';
document.body.appendChild(s);
