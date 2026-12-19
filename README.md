# Kitchen Dashboard

A touch dashboard for the kitchen wall: a Raspberry Pi 4 with an 800×480
screen that finds recipes and shows them as clean text, walks you through
them step by step with timers, keeps the recipes you like, and plays your
Spotify music. Everything runs on the Pi itself, in a calm "zen" design made
of blocks.

![Home](docs/screenshots/01-home.jpg)

The interface is in French, because it lives in a French kitchen. Code and
docs are in English. All the screenshots below come from the real app in demo
mode (`bash scripts/screenshots.sh`), at the screen's real size.

---

# What it does

## The home board

The home screen is a board of blocks rather than a menu. The clock, the date,
**the weather** (now, today's low and high, rain when it is likely) and a
greeting ("Bonjour" or "Bonsoir" depending on the time) sit on the left, with
shortcuts to the ideas, the shopping list and the timers.
The right-hand side has the recipe search, a block that brings you back to
your recipe, the music player and the next timer. There is no tab bar: you tap
a block to open its screen, and every screen has a « ← » button that says
where it goes back to. Deeper screens also get a round 🏠 button that goes
straight home.

**Light or dark, by itself.** The interface turns dark at sunset and light
again at sunrise, at the weather's town (sunrise and sunset times from
Open-Meteo, in local time; 07:30 / 19:00 until the first forecast arrives).
The switch at the bottom left of the home (☀︎ / ☾) changes it by hand until
the next sunrise or sunset, then the automatic mode takes over again. Every
screen follows, with the keyboard, the menus and the queue. The theme is
applied before the first paint, so the screen never flashes white at night.

| Light | Dark |
|---|---|
| ![Home, light](docs/screenshots/01-home.jpg) | ![Home, dark](docs/screenshots/dark/01-home.jpg) |
| ![Recipe, light](docs/screenshots/04-recipe.jpg) | ![Recipe, dark](docs/screenshots/dark/04-recipe.jpg) |
| ![Music, light](docs/screenshots/11-music-playlist.jpg) | ![Music, dark](docs/screenshots/dark/11-music-playlist.jpg) |

Every screen also exists in dark in `docs/screenshots/dark/`.

| While cooking | |
|---|---|
| ![Home with a recipe in progress](docs/screenshots/06-home-resume.jpg) | While you cook, the middle block says **« Reprendre · étape 8 sur 11 »** and takes you back to the exact step. The timer block shows the timer that ends next, with its ring. The player block controls the music without leaving the home. |

## Finding a recipe

Type a dish with the on-screen AZERTY keyboard. It has French accents on a
long press and pushes the screen up so the field is never hidden. A round ✕
empties any search field. The dashboard searches recipe sites (Marmiton,
750g) on the Pi and lists what it finds. You can also **paste a recipe's
link** from any site, such as Journal des Femmes or CuisineAZ, and it opens
inside the dashboard the same way.

| Keyboard | Results |
|---|---|
| ![On-screen keyboard](docs/screenshots/02-keyboard.jpg) | ![Search results](docs/screenshots/03-results.jpg) |

## Reading a recipe

A recipe always opens **inside the dashboard, as clean text**: no web page,
no ads, no cookie banner. The left column has the photo, the times, a
servings stepper that **rescales every quantity** (with ½, ¼ and ⅓ where it
reads better), « Garder » to save it and « Cuisiner » to start cooking. You
tap an ingredient to tick it off. That column scrolls under the buttons and
the music strip, behind a soft blur.

![Recipe sheet](docs/screenshots/04-recipe.jpg)

## Cooking mode, step by step

« Cuisiner → » shows **one step at a time** in large type you can read from
across the kitchen. The bar at the top shows where you are. When a step gives
a duration ("45 minutes"), the duration is highlighted and the timer card
offers to start it in one tap. Steps without a duration offer 5, 10 and 20 min
quick timers. Under the text you see the ingredients this step needs. The
screen stays on while you cook, and you can leave and come back to the same
step from the home.

![Cooking mode](docs/screenshots/05-cooking.jpg)

## Timers

Several timers can run at once: those started from a recipe step, and your
own (1, 5, 10 or 30 min, or any length with the stepper). Each one can be
paused, given one more minute, or removed. When one ends, it **rings** and a
card stays on top of every screen until you tap « Arrêter », or « +1 min » if
it needs a bit longer. Timers survive a page reload, and a restart of the Pi:
they live on the Pi, so the [Kitchen Remote](#kitchen-remote) shows and
drives the same ones.

| Timers | Alarm |
|---|---|
| ![Timers](docs/screenshots/07-timers.jpg) | ![Alarm](docs/screenshots/08-alarm.jpg) |

## Recipe ideas, by Claude

Not sure what to cook? Say what is in the fridge (or nothing), pick a few
wishes (quick, in season, vegetarian, comforting, light, for guests) and ask.
Claude suggests four varied dishes that fit the season, the fridge and the
taste shown by your saved recipes, each with a short reason, a time and what
it uses from the fridge. Tapping an idea searches for it on the recipe sites,
so it ends in a real recipe with cooking mode and timers.

![Recipe ideas](docs/screenshots/13-ideas.jpg)

**No API key? Use your Claude subscription.** Without `ANTHROPIC_API_KEY` on
the Pi, the button reads « 📱 Sur mon téléphone ». It shows a QR code: scanned
with the phone's camera, it shows the request as text: copy it, paste it in
the Claude app and send. The answer comes from your own Claude plan (Pro, Max…) at no extra cost. With a
key, the ideas appear directly on the dashboard (API, paid per request), and
the round 📱 button next to « Des idées » still sends the same request to the
phone. Under the wishes, the screen shows what this month's requests cost and,
if you tell it how much credit you loaded (`KD_AI_CREDIT`), an estimate of what
is left.

![Recipe ideas on the phone](docs/screenshots/14-ideas-phone.jpg)

## Shopping list

On a recipe, « 🛒 Aux courses » adds every ingredient you have not ticked
(ticked means "already at home"), at the chosen number of servings. You can
also type items. The list is grouped by recipe. Ticked items go to « Dans le
panier » and can be cleared. To take the list with you, **scan the QR code
with the phone's camera**: it holds the list itself as text, so it works with
no app, no account and no network.

![Shopping list](docs/screenshots/12-shopping.jpg)

## My recipes (« Mon carnet »)

Saved recipes are stored on the Pi, with their full text, so they open
instantly and still work if the site changes or goes away. You can filter by
name or by source; a long site name is cut with « … » so its filter never
gets wider than the search field, and its number of recipes always shows.

![My recipes](docs/screenshots/09-carnet.jpg)

## Music

The dashboard is a Spotify Connect device (Spotify Premium is needed). It can
also drive Spotify playing on another device, such as your phone. The Music
screen shows what is playing, with:

- play, pause, next and previous, plus **shuffle**;
- a volume slider that follows your finger live;
- **♥** to add the playing song to your liked songs, or remove it;
- **where the sound plays**: the button at the top right lists your Spotify
  devices (this dashboard, a computer, your phone, a speaker…). Tap one and the
  music moves there, still playing. Bring it back to the dashboard the same way.
  If Spotify loses the dashboard (network drop, long idle), it comes back in
  the list by itself within about two minutes.

Below that, you can browse **your** playlists, followed artists, albums or
liked songs, all of them: the list loads 50 at a time and the next ones come
as you scroll near the end. You can also search all of Spotify by kind. **« Pour toi »** holds three
selections made from your listening: « Tes titres du moment », « Tes
classiques » and « Écoutés récemment »; each opens, plays in order or
shuffled (the first time, « Pour toi » asks you to log in to Spotify again
for two new permissions). Spotify's own mixes (Daily Mix, Discover Weekly, Release Radar,
radios) are not given to apps since late 2024. A mix you save in your library
in the Spotify app shows in your playlists and plays with « Lecture » or
« Aléatoire », but Spotify does not give its songs, so the dashboard says so
instead of listing them (since February 2026 only your own playlists list
their songs). Opening a playlist or an album
lists its songs without playing anything yet. « Lecture » plays it in order,
« Aléatoire » shuffles it, and tapping a song plays from that song, also
when shuffle is on (Spotify would otherwise start on a random song). A small
terracotta **♥** marks every liked song and every album saved in your albums,
in all the lists, search results and the queue.

**Press and hold** a song, album, playlist or artist for a small menu: ♥ like
(or add the album to your albums), « Lire ensuite », « Ajouter à la file »,
play or shuffle it, or jump to its artist or album.

**The queue** (☰ at the top right, with the number of songs waiting) shows
what plays now, the songs you added (drag ≡ to reorder, ✕ to remove, « Tout
retirer »), then what Spotify plays after. « Suivant » plays your songs first.
Tap any song of the queue to jump straight to it: it starts at once, without
passing through the songs before it (a playlist song starts inside its
playlist, which goes on after it). In a shuffled playlist the order shown is
kept: the songs after it play as listed, then the rest of the playlist, with
no new shuffle (the shuffle button goes off, since the order is now fixed).

**Full screen**: tap the cover (or ⤢) for « En écoute » in big: the cover,
title, artist and album on a background in the cover's colours, with the
controls and what comes next. It follows each new song, and opens by itself
as a screen saver after 2 minutes without a touch while music plays (not in
cooking mode). The ♥ at the top right likes or unlikes the song. A tap anywhere but on the
controls, or a swipe down, closes it.

| Library | Inside a playlist |
|---|---|
| ![Music](docs/screenshots/10-music.jpg) | ![Playlist](docs/screenshots/11-music-playlist.jpg) |

| Where the sound plays | Long press on a song |
|---|---|
| ![Devices](docs/screenshots/15-music-devices.jpg) | ![Menu](docs/screenshots/18-music-menu.jpg) |

| « Pour toi » | |
|---|---|
| ![For you](docs/screenshots/19-music-for-you.jpg) | Selections from your listening history: what you play these weeks, your all-time favourites, and the last songs played. Spotify's own Daily Mix are not available to apps. |

| Queue | Full screen / screen saver |
|---|---|
| ![Queue](docs/screenshots/17-music-queue.jpg) | ![Full screen](docs/screenshots/16-music-fullscreen.jpg) |

On the other screens, the music shrinks to a small strip at the bottom left.

## Kitchen Remote

A round wireless touch remote (ESP32-S3, 1.75" AMOLED) that sits on the
worktop: music, timers and a voice shopping list without walking to the wall.
It has [its own repository](https://github.com/AbsolutRenal/ESP32-KitchenDashboard-RemoteControl);
the dashboard is its server:

- **music:** the remote shows what the dashboard plays, with the cover, and
  sends play / pause, next / previous and the volume; the dashboard's player
  carries them out, on whatever Spotify device plays;
- **timers:** the same list on both. A timer started on the remote shows on
  the dashboard, one started from a recipe shows on the remote; both ring at
  the end, and stopping or « +1 min » on either silences both;
- **shopping list by voice:** hold the remote, say « il faut du lait et des
  œufs », let go: the Pi transcribes it (whisper.cpp, on the Pi itself) and
  adds « lait » and « œufs » to this list, which shows them at once; a swipe
  on the remote within 5 s takes them off again.

## Coming next

Hands-free control with a Leap Motion (next step in cooking mode with a wave),
and maybe a second theme in the neo-brutalist style.

---

# How it works

## Overview

```mermaid
flowchart LR
  subgraph Pi["Raspberry Pi 4 (800×480 touch screen)"]
    K["Chromium kiosk<br/>(kitchen-kiosk service)"] -->|http://127.0.0.1:5000| F
    subgraph F["Flask + waitress (kitchen-backend service)"]
      API["/api/recipes · /api/favourites · /api/shopping<br/>/api/ideas · /api/weather · /api/spotify"]
      DB[("SQLite<br/>data/dashboard.db")]
      API --- DB
      HUB["kitchen-hub :8765<br/>(thread, asyncio)<br/>timers, music relay"]
      HUB --- DB
    end
  end
  API -->|search pages + recipe pages| Sites["Marmiton, 750g,<br/>any recipe link"]
  K -->|Web API + Web Playback SDK| Spotify["Spotify"]
  API -->|OAuth tokens| Spotify
  API -->|recipe ideas| Claude["Claude API<br/>(Anthropic)"]
  API -->|forecast| Meteo["Open-Meteo"]
  R["Kitchen Remote<br/>(ESP32, Wi-Fi)"] <-->|"WebSocket<br/>state ↔ commands, cover"| HUB
  K <-->|"WebSocket (kiosk)<br/>timers, player state"| HUB
```

- **Front end:** a single page in plain HTML, CSS and JavaScript, using native
  ES modules with **no build step**. The Pi serves the files as they are, so a
  change is just a `git push`.
- **Backend:** a small Flask app (served by waitress in production) on port
  5000. It searches and extracts recipes, stores the saved recipes in SQLite
  and handles the Spotify login. It needs no server on the Internet.
- **Recipes:** the backend reads the sites' search pages, then extracts each
  recipe from its schema.org data with
  [recipe-scrapers](https://github.com/hhursev/recipe-scrapers). It falls
  back to a reader mode for pages without recipe data
  ([ADR-001](docs/decisions/ADR-001-recipes-from-the-web.md)). Sites whose
  robots.txt forbids automated search (Journal des Femmes, CuisineAZ) are not
  searched, but their links open fine.
- **Spotify:** the page is a Web Playback SDK device. The SDK never reconnects
  by itself, so once a minute the page checks that it is still in Spotify's
  device list; after two misses (or when the network comes back) it
  reconnects, and the dashboard shows up again without a restart. All commands go through
  the Web API, so the same buttons drive the Pi or any other device
  ([ADR-002](docs/decisions/ADR-002-spotify-audio.md)). The device list is
  `GET /me/player/devices`; choosing one is `PUT /me/player` (transfer,
  playing kept), and new playback goes to the active device. The API can
  add to Spotify's queue but not remove or reorder, so the dashboard keeps
  « your » queue itself (in the browser) and hands Spotify one song at a
  time, 12 s before the end of the playing one, on whatever device plays. The code follows the
  February 2026 Web API changes: the generic `/me/library` endpoint and
  playlist `items`.
- **Recipe ideas:** the backend calls Claude (`claude-opus-5-5`, low effort,
  through the official `anthropic` Python SDK) with the date, the fridge, the
  wishes and the saved recipe titles. A JSON schema (structured outputs) fixes
  the answer's shape, and server-side fallback covers a model decline. The key
  (`ANTHROPIC_API_KEY`) stays in the Pi's `.env`. Without a key,
  `POST /api/ideas/link` builds a short French prompt and returns it with a
  QR code holding the text (SVG, `qrcode`), to paste in Claude on the phone,
  answered by the user's Claude subscription. (A `claude.ai/new?q=` link was
  tried first: the mobile app opens but drops the prefilled text.) The API gives no
  credit balance, so each call's tokens and estimated cost (Opus 5.5 prices)
  go in the `ai_usage` table; `GET /api/ideas/usage` sums them.
- **Weather:** [Open-Meteo](https://open-meteo.com), free and keyless; the
  backend geocodes `KD_WEATHER_CITY` once and caches the forecast 15 minutes.
  Towns that share a name take their department: « Montreuil en Pas-de-Calais »,
  « Montreuil, Pas-de-Calais » or « Montreuil (62) ». When it fails, the block
  says so and tries again every minute.
- **Shopping list:** a SQLite table on the Pi; the QR code is an SVG made by
  the backend (`qrcode`) holding the list as plain text.
- **kitchen-hub** (`src/backend/hub`): a WebSocket service on port 8765, in
  a thread of the backend (waitress does not do WebSockets), standard library
  only. It speaks the Kitchen Remote's protocol v1 (JSON, a full `state` on
  every change and every 15 s, `timer_done`). The remote proves itself with
  `KD_REMOTE_TOKEN`; the kiosk page connects as « kiosk », accepted from the
  Pi itself only. The hub **owns the timers** (SQLite table `timers`). For the
  music it is a relay: the page tells it what plays (`music_state`, with the
  next and previous tracks) and sends their covers ahead as 300×300 raw
  RGB565 (`art`), so a swipe on the remote is instant; the remote downloads them from
  `GET /api/remote/art.rgb565` without decoding anything; the remote's
  commands go to the page, which plays. It reads the shopping count from the
  same database, and takes the remote's dictations on `POST /api/voice`: the
  WAV is transcribed by whisper.cpp on the Pi (`src/backend/hub/voice.py`),
  the sentence split into items added to the list, with an undo token. A
  silent recording is not transcribed (whisper invents « [Musique] » in
  silence, in 16 s), and what whisper writes for non-speech ([Musique],
  (rires), ♪…) is dropped.
  The remote also shows the list's QR code: the hub serves the dashboard's own
  one (same text, error correction L) as modules on
  `GET /api/remote/shopping-qr.bin?v=`, its version in the state.
- **Timers:** the page applies a command at once and sends it to the hub,
  whose list then replaces its own; it proposes the ids, so a recipe step
  knows its timer straight away. Without the hub (backend restarting) the page
  runs the timers alone and hands them over when it is back. A copy stays in
  `localStorage`. The alarm sound uses Web Audio.
- **Cooking progress, last recipe:** kept in the browser's `localStorage`, so
  they survive a reload. The screen stays on through the Wake Lock API.

## Front end modules (`src/frontend/js`)

| Module | Role |
|---|---|
| `nav.js` | Home plus a stack of pushed screens, « ← » and 🏠, the player strip |
| `recipes.js` | Search, results, recipe sheet, save, carnet, the home « Reprendre » block |
| `recipe-text.js` | Pure text helpers: durations in steps, quantity scaling, ingredient names |
| `cook.js` | Cooking mode: steps, step timer, ingredients of the step, Wake Lock |
| `timers.js` | Several timers, ringing, the alarm card; a client of kitchen-hub |
| `hub.js` | Link to kitchen-hub: hello as the kiosk, reconnection, the hub's clock |
| `remote-link.js` | The Kitchen Remote's music: what plays, 3 tracks each side, and their covers (RGB565, sent ahead so a swipe on the remote is instant) to the hub; the remote's commands to the player |
| `player.js` | Music state; Spotify back end or demo back end |
| `music.js` | Music screen, shared controls, library, search, ♥, live volume, device list |
| `theme.js` | Light / dark: automatic from sunset to sunrise (`sun` of `/api/weather`), the home switch overrides it until the next change (`body.dark`) |
| `queue.js` | Queue sheet: now, « ajoutés par toi » (drag to reorder, remove), then Spotify's |
| `ctxmenu.js` | Long-press menu on songs, albums, playlists, artists |
| `nowfull.js` | « En écoute » full screen and the 10-minute screen saver |
| `weather.js` | Weather block on the home (WMO codes → French label and icon) |
| `shopping.js` | Shopping list screen, « Aux courses » from a recipe, QR code |
| `ideas.js` | Ideas screen: fridge, wishes, Claude's ideas → recipe search |
| `keyboard.js` | On-screen AZERTY keyboard |
| `clearable.js` | Round ✕ in search fields |
| `dragscroll.js` | Drag to scroll when the touch screen reaches Chromium as a mouse |
| `clock.js`, `main.js` | Clock and greeting; boot order |

More detail: [docs/architecture.md](docs/architecture.md). The design system
(palette, fonts, layout rules) is in [docs/design.md](docs/design.md).

## Repository layout

```
src/backend/      Flask app, SQLite, recipe search and extraction, API routes; hub/ (kitchen-hub, WebSocket)
src/frontend/     index.html, css/main.css, js/ (ES modules), assets/ (Inter, Caladea fonts)
tests/            backend (pytest), behaviour tests (Playwright, 800×480 touch), screenshots, fixtures
scripts/          run.sh (dev launcher), screenshots.sh (README images), migrate-from-v1.sh
deploy/           systemd services, kiosk launcher, sudoers rule, git post-receive hook
docs/             architecture, design, behaviour rules ↔ tests, decisions (ADR), screenshots
ISSUES.md         known issues and open risks
```

## Run it

```bash
bash scripts/run.sh --demo     # Mac or Pi: the app plus an 800×480 window, fake music
```

On the Mac the app uses port 5050, because AirPlay owns 5000. Installing on the
Pi, the keys in `.env` (Spotify, Anthropic, the weather town) and the V1 → V2
migration are described in [INSTALL.md](INSTALL.md).

**Deploying** is a push. From your computer, `git push pi master` sends the code to
the Pi. A post-receive hook there checks it out, installs the dependencies
and restarts the `kitchen-backend` and `kitchen-kiosk` services. `.env` (the
Spotify keys) and `data/` (saved recipes, Spotify login) stay on the Pi and
are never overwritten.

## Tests

```bash
bash tests/run-tests.sh
```

This runs 45 backend tests (pytest, on real saved pages from Marmiton, 750g,
CuisineAZ and Journal des Femmes, plus the shopping, weather and ideas APIs
with Claude and Open-Meteo mocked, and kitchen-hub with real WebSocket
clients) and 58 behaviour tests in real Chromium at
800×480 with touch events. The behaviour tests cover navigation, the
keyboard, search, recipes, cooking mode, timers, music, weather, shopping
list, ideas, scrolling, layout, and a fake Kitchen Remote (Node's WebSocket)
driving timers and music through kitchen-hub. They run against a fake recipe site, the
demo music and fixed weather and ideas, so they need neither the Internet,
Spotify nor an Anthropic key.
[docs/behaviour-rules.md](docs/behaviour-rules.md) maps each behaviour rule
to its test.

## Keeping this README current

Every change that adds or changes a feature, or changes what a screen looks
like, updates this README in the same commit:

1. Run `bash scripts/screenshots.sh` and check the images in
   `docs/screenshots/` (light) and `docs/screenshots/dark/`. A new screen gets a new step in
   `tests/e2e/screenshots.mjs` and its own image here.
2. Describe the feature under **What it does**, and the technical side
   (modules, API, data) under **How it works**.
3. Update the test counts and [docs/architecture.md](docs/architecture.md).
