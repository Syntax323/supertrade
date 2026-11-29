# SuperTrade

Alpaca stock monitor: holdings, ledger, charts with drawing tools and indicators, multichart, heatmap, news and screener.
One codebase, two targets: a **Windows desktop app (Electron)** and a **web build** (static files).

## First run

```
npm install
(.env holds your Alpaca keys. On a new machine: copy .env.example .env and fill it in)
npm run dev:desktop
```

You can also skip `.env` and paste the keys into the ☰ menu inside the app.

## Commands

| Command | What it does |
|---|---|
| `npm run dev:desktop` | Desktop app with live reload (Vite + Electron) |
| `npm run start` | Build, then run the desktop app the way it ships |
| `npm run dist` | Build the Windows installer and portable exe into `release/` |
| `npm run dev` | Web version in the browser at http://localhost:5173 |
| `npm run build:web` | Static web build in `dist/` (host it anywhere) |
| `npm test` | Checks that no keys are in the source and `.env` is ignored |

## Where things live

```
index.html         page markup
src/style.css      all styles
public/app.js      the app (one script for now, split into modules over time)
src/main.js        picks the platform, then loads app.js
src/platform/      web.js: what the browser version provides
electron/main.js   desktop shell: window, data file, encrypted keys, direct network access
electron/preload.js  exposes window.platform to the page (store, keys, fetchText)
```

`app.js` only talks to files, keys and the network through `window.platform`, so the same code runs in both targets.

## Desktop vs web

| | Desktop | Web |
|---|---|---|
| Data (ledger, settings) | `%APPDATA%\Stock Monitor\store.json` | browser localStorage |
| API keys | encrypted in `%APPDATA%\Stock Monitor\keys.bin` (Windows DPAPI); first run reads `.env` | browser localStorage |
| News | fetched directly | free CORS proxies |
| New window | native window, shares data live | browser window |

Keys never go into the built web files. The web version asks for them in the ☰ menu.

## Notes

- `.env` is git-ignored. Only `.env.example` is committed.
- Keep `node_modules/`, `dist/` and `release/` out of OneDrive sync if you can (or keep this repo outside OneDrive). They are large and change constantly.
- If `npm run dist` fails with a symbolic-link error, turn on Windows Developer Mode (Settings → For developers) and run it again.
- Moving from the old single-file page: export your ledger CSV there and import it here.
