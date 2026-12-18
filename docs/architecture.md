# Architecture (V2)

Single page app in plain HTML/CSS/JS (native ES modules, no build step: the
Pi edits and reloads without a Node toolchain), served by a small Flask app
(waitress in production) on port 5000. Everything runs on the Pi; nothing
needs a server on the Internet.

## Backend (`src/backend`)

| File | Role |
|---|---|
| `app.py` | `create_app()`, serves the front end with `Cache-Control: no-cache` (a deploy is always picked up, cf. BUG-001), `/api/health`, `/api/config` |
| `config.py` | Paths (`data/`, `.env` at the repo root, same as V1); reads `.env` without overriding the environment |
| `db.py` | V1 `favourites` table, upgraded in place (`recipe_json`, `total_time`); `shopping` table |
| `recipes_core.py` | Search on Marmiton / 750g search pages, schema.org extraction with recipe-scrapers, reader fallback (ADR-001) |
| `routes/favourites.py` | `GET/POST /api/favourites[/]`, `GET/DELETE /api/favourites/<id>` |
| `routes/recipes.py` | `GET /api/recipes/search?q=`, `GET /api/recipes/extract?url=` |
| `routes/weather.py` | `GET /api/weather`: Open-Meteo forecast for `KD_WEATHER_CITY` (department hint for shared names), cached 15 min |
| `routes/shopping.py` | `GET/POST/DELETE /api/shopping`, `PATCH/DELETE /api/shopping/<id>`, `qr.svg`, `text` |
| `routes/ideas.py` | `POST /api/ideas`: Claude (`claude-opus-5-5`, structured output) with date, fridge, wishes, saved titles; `POST /api/ideas/link`: the request as text + QR SVG, pasted in Claude on the phone; `GET /api/ideas/usage`: cost of the dashboard's own calls (`ai_usage` table), credit left if `KD_AI_CREDIT` |
| `routes/spotify.py` | `login`, `callback`, `token`, `status`; same scopes and token file as V1 |
| `hub/server.py` | kitchen-hub, for the Kitchen Remote: WebSocket `:8765/ws` (`KD_HUB_PORT`), started by `app.py` in a daemon thread with its own asyncio loop and SQLite connection. Protocol v1 (Kitchen Remote repository, `protocol/README.md`): `hello` (remote: `KD_REMOTE_TOKEN`, else close 4001; kiosk: from loopback only), full `state` on every change and every 15 s (with `utcOffsetMin`, the Pi's time zone: the remote shows the time on standby without NTP), `timer_done`. Owns the `timers` table (start with an id proposed by the page, pause, resume, add, cancel, import). Relays the remote's `music` commands to the kiosk; keeps the kiosk's `music_state` (with `next` / `prev`: up to 3 tracks each side, nearest first) and up to 12 covers (`art`, RGB565, one `artVersion` each; the same cover sent again keeps its version). HTTP on the same port: `GET /api/remote/art.rgb565?size=N&v=artVersion` (nearest-neighbour resize; no `v`: the playing track's), `GET /health` |
| `hub/voice.py` | Voice shopping: `whisper_transcriber()` runs whisper.cpp's `whisper-cli` (`KD_WHISPER_CLI` / `KD_WHISPER_MODEL`, else `~/whisper.cpp`; French, a prompt of kitchen words; `KD_VOICE_FAKE` in tests), `items_from()` turns « il faut du lait, des œufs et deux baguettes » into `lait`, `œufs`, `2 baguettes`. The hub's `POST /api/voice` (WAV, `X-KR-Token`) adds them to the `shopping` table (no duplicate of an item still to buy), broadcasts `shopping_added` with an undo token; `{"type":"shopping","action":"undo"}` removes exactly the rows added; 503 while whisper is not installed |
| `hub/wsmini.py` | Minimal WebSocket (RFC 6455), standard library only, from the Kitchen Remote repository |

## Front end (`src/frontend/js`)

| Module | Role |
|---|---|
| `nav.js` | Home + stack of pushed screens, « ← » labelled with where it goes back; compact player strip on recipe screens |
| `keyboard.js` | AZERTY keyboard, accents on long press, lifts the screen above the keyboard |
| `recipes.js` | Search, results, recipe sheet (servings, ingredients to tick, timers on steps), save, carnet, home « Reprendre » block |
| `recipe-text.js` | Pure text helpers: durations in steps, quantity scaling, ingredient names |
| `cook.js` | Cooking mode: one step at a time, step timer, ingredients of the step, screen kept on (Wake Lock) |
| `timers.js` | Several timers, ring (Web Audio) + card on top until « Arrêter ». Client of kitchen-hub: a command is applied at once and sent; the hub's `state` replaces the list, keeping the timers the hub does not know yet (handed over with `import` on every connection: started while it was away, or from a `localStorage` older than the hub). `?hub=0`: page only (the behaviour tests, fake clock) |
| `hub.js` | WebSocket to kitchen-hub (port from `/api/config`), hello as « kiosk », reconnects every 2 s, `now()` on the hub's clock |
| `remote-link.js` | Kitchen Remote music: publishes `music_state` when what the remote shows changes (not every second), with 3 tracks each side: « previous » only from the tracks this page saw played (a stack that follows jumps of several tracks both ways; Spotify's history only before anything was seen), « next » from Spotify's queue cut at its first repeat (Spotify loops a short queue); sends their covers ahead as 300×300 RGB565 base64; holds the volume the remote asked until the device reports it, with one volume request in flight at a time (the latest value only, while the ring is dragged); runs the relayed commands (toggle, next, previous track, volume, like) on `player.js` |
| `player.js` | Music state hub; Spotify back end (Web Playback SDK device + Web API commands, polling `/me/player` every 5 s and at 0.3 / 0.9 / 1.8 / 3.2 s after a command, since a Connect device such as a TV applies it late); `neighbours()`: up to 3 tracks that successive « next » / « previous » would play (our list first, then `GET /me/player/queue`, or the SDK's track window; `/me/player/recently-played` as a fallback); `prev({ track: true })` always goes to the previous track or demo back end; device list (`GET /me/player/devices`) and transfer (`PUT /me/player`); commands go to the active device; the dashboard queue (`enqueue`, `moveQueued`, `removeQueued`, fed to `POST /me/player/queue` one track at a time, 12 s before the end) and `upcoming()` (`GET /me/player/queue`); `jumpQueued` / `jumpUpcoming` start a queued song at once (context + offset, or a uris list; never repeated « next »); `savedMany` (♥, `GET /me/library/contains`, 20 uris a call, cached); `libraryPage(kind, next)` gives the user's playlists / albums / liked songs / artists 50 at a time (`next` = Spotify's next URL; `music.js` asks for it when the list nears its end, 400 px); `library('mix')` builds « Pour toi » from `/me/top/tracks` and `/me/player/recently-played`; `detail()` of a playlist whose items Spotify refuses returns `{locked: true}` (plays as a context, no list) |
| `music.js` | Music screen, shared controls (home block, strip), library and Spotify search by kind, device picker; long press wired to `ctxmenu.js` |
| `theme.js` | Light / dark theme: `body.dark` overrides the colour variables and the few fixed colours (end of `main.css`). Automatic: dark between sunset and sunrise from `/api/weather` `sun` (local "HH:MM", cached in `kd.sun`); a tap on the home switch stores `kd.theme` = `{mode, until: next sunrise/sunset}`. The shown theme (`kd.theme.now`) is applied by an inline script in `index.html` before the first paint |
| `queue.js` | Queue sheet (now, the dashboard's list with drag ≡ / ✕, then Spotify's) |
| `ctxmenu.js` | Long-press menu (500 ms) on music rows; eats the click that ends the press |
| `nowfull.js` | « En écoute » full screen (cover colours on a canvas), screen saver after 2 min idle while playing |
| `clearable.js` | Round ✕ inside search fields, shown while they hold text |
| `weather.js` | Home weather block |
| `shopping.js` | Shopping list, « Aux courses » from a recipe, QR code |
| `ideas.js` | Ideas screen (Claude), an idea runs the recipe search |
| `dragscroll.js` | Drag to scroll when the touch screen reaches Chromium as a mouse |
| `main.js` | Boot order |

Layers, bottom to top: screens, « ← » (z 50) and player strip (40), timer
alarm (900), keyboard (1000), toast (1100). Design: zen, in blocks (see
`docs/design.md`).

## Notable choices

- kitchen-hub runs inside the backend process rather than as a third systemd
  service: one thing to deploy and restart, and the hub shares `.env` and the
  database path. If its port is taken, the dashboard still runs (timers in the
  page).

- Spotify commands go through the Web API, not the SDK: the same buttons drive
  the Pi, the phone, or a Raspotify device (ADR-002 plan B works unchanged).
- The Web Playback SDK never reconnects by itself: a watchdog checks once a
  minute that the page's device id is still in `GET /me/player/devices` and,
  after two misses or on the browser's `online` event, runs `disconnect()` then
  `connect()` (before this, the dashboard vanished from Spotify until the kiosk
  restarted).
- The dashboard does not grab playback when it starts (V1 transferred
  playback on load, which paused the phone after every restart).
- No tab bar and no bubble since the zen redesign: the player is a block on
  the home and a strip elsewhere, always a separate button from navigation.
- Fields use `inputmode="none"`: no system keyboard, native caret kept.
