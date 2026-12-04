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
| `db.py` | V1 `favourites` table, upgraded in place (`recipe_json`, `total_time`) |
| `recipes_core.py` | Search on Marmiton / 750g search pages, schema.org extraction with recipe-scrapers, reader fallback (ADR-001) |
| `routes/favourites.py` | `GET/POST /api/favourites[/]`, `GET/DELETE /api/favourites/<id>` |
| `routes/recipes.py` | `GET /api/recipes/search?q=`, `GET /api/recipes/extract?url=` |
| `routes/spotify.py` | `login`, `callback`, `token`, `status`; same scopes and token file as V1 |

## Front end (`src/frontend/js`)

| Module | Role |
|---|---|
| `nav.js` | 3 tabs + stack of pushed pages; `onChange` listeners |
| `keyboard.js` | AZERTY keyboard, accents on long press, lifts the field's container above the keyboard |
| `recipes.js` | Search, results, recipe view, save, favourites with accent-insensitive filter |
| `player.js` | Music state hub; Spotify back end (Web Playback SDK device + Web API commands, polling `/me/player`) or demo back end |
| `bubble.js` | Bubble + mini player: open in place, close on outside tap / 10 s idle |
| `music.js` | Music tab, shared controls, Spotify search (10 results max per type) |
| `main.js` | Boot order |

Layers, bottom to top: background, tab screen, tab bar + bubble (z 200),
mini player (210), pushed pages (300), keyboard (1000).

## Notable choices

- Spotify commands go through the Web API, not the SDK: the same buttons drive
  the Pi, the phone, or a Raspotify device (ADR-002 plan B works unchanged).
- The dashboard does not grab playback when it starts (V1 transferred
  playback on load, which paused the phone after every restart).
- The bubble is a `<button>` of its own; no code path from it reaches `nav`.
- Fields use `inputmode="none"`: no system keyboard, native caret kept.
