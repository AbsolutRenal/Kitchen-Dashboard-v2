# Kitchen Dashboard V2

Full-screen touch web app for a Raspberry Pi 4 with a 800×480 screen, on the
kitchen wall: search recipes and read them as clean text, save them, and
control Spotify. V2 is a rewrite of V1 that keeps its design, its behaviour
rules (C1 to C21) and its configuration (`.env` names, port 5000, Spotify
redirect URI `http://127.0.0.1:5000/api/spotify/callback`, `data/`, Pi paths
and services), so it can replace V1 on the Pi without reconfiguring anything.

UI text is in French; code and docs are in English.

## Try it

```bash
bash scripts/run.sh --demo     # Mac or Pi: app + 800×480 window, fake music
```

Details, Spotify and the Pi: see [INSTALL.md](INSTALL.md).

## Status

| Step (V1 doc, section 13) | State |
|---|---|
| 1. Risk prototypes | Recipes: validated by the user on the Mac. Spotify sound on the Pi: to test |
| 2. 800×480 mockup | Replaced by the real app, reviewed directly (user's choice) |
| 3. Foundation: backend, favourites, navigation, keyboard, bubble + mini player, behaviour tests | **Done**, 27 behaviour tests + 17 backend tests |
| 4. Full Spotify (search by kind, my playlists / albums / artists / liked tracks, track lists, play in order or shuffled), local recipes, AI suggestions, timers | Spotify and local recipes done, to test on the Pi; AI suggestions and timers to do |
| 5. Kiosk install, fixed deploy hook, V1 → V2 migration script | Done, tested on a fake Pi; to run on the real Pi |
| 6. Leap Motion | Later |

## Layout

```
src/backend/        Flask app (app.py), SQLite (db.py), recipe search + extraction (recipes_core.py), routes/
src/frontend/       index.html, css/main.css, js/ (ES modules, no build step), assets/ (fonts, background)
tests/              backend (pytest), e2e behaviour tests (Playwright, 800×480 touch), fixtures
scripts/            run.sh (dev launcher), migrate-from-v1.sh (replace V1 on the Pi)
deploy/             systemd services, kiosk launcher, sudoers rule, git hook
docs/               architecture, behaviour rules ↔ tests, decisions (ADR), prototypes
prototypes/         step-1 prototypes, kept for the Spotify/Widevine check on the Pi
ISSUES.md           bugs and open risks
```
