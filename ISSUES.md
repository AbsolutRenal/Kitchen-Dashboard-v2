# Issues

Tracked by hand at the user's request (rule C20). One entry per bug or open
risk; close it with the commit and the test that proves the fix.

## Open

### SPOTIFY-002 The dashboard disappeared from the Spotify devices
- Seen Dec 10 2026: after two days on, the dashboard was no longer in
  Spotify's device list (token fine, services running); a kiosk restart
  brought it back. The Web Playback SDK does not reconnect after it loses its
  connection.
- **Fixed Dec 10 2026:** the page checks once a minute that it is still listed
  and reconnects after two misses or when the network comes back.

### RECIPES-001 Journal des Femmes cannot be searched
- Its `robots.txt` forbids automated use of its search pages (`/search/`,
  `/recherche/`, `/s/`); its results also come from a private API. Not added
  as a search source on purpose.
- Its recipe pages are allowed and carry schema.org data: typing or pasting a
  recipe link in the home search opens it and it can be saved (unit test on a
  real saved JDF page + e2e test).

### PHASE2-001 Phone QR code and cost line not yet confirmed on the Pi
- Claude ideas confirmed on the Pi (Dec 5 2026), on the dashboard with a key.
- First try on the Pi: « unknown city » for a town whose name is shared by
  two towns (the whole text, department included, was sent to the
  geocoder). Fixed: the department after « en », a comma or in brackets
  picks the town. Confirmed on the Pi (Dec 5 2026).
- The QR code first held a `claude.ai/new?q=` link: on the phone the Claude
  app opened but without the request (Dec 5 2026). It now holds the request
  as text to copy and paste. Still to try: the phone camera offers to copy
  it; the cost line counts the real usage after a request.

### MUSIC-003 Spotify's own mixes are not available
- Daily Mix, Discover Weekly, Release Radar, radios and the « made for you »
  home are not given to apps in development mode (404 since Nov. 2024; no
  endpoint for the home feed). Since Feb. 2026 a playlist the user does not own
  gives its name but not its songs. So: « Pour toi » is built from
  `/me/top/tracks` (short and long term) and `/me/player/recently-played`
  (scopes `user-top-read`, `user-read-recently-played`: log in again once), and
  a saved Spotify mix plays as a context without its list of songs.
- To check on the Pi (Dec 8 2026): that a saved Daily Mix shows in « Mes
  playlists » and plays, and that the three « Pour toi » lists fill.

### MUSIC-002 Queue, long press and full screen not yet tried with the real Spotify
- Built Dec 6 2026 and tested with the demo music only. To check on the Pi:
  « Ajouter à la file » then « Suivant » plays it (`POST /me/player/queue`),
  the list keeps going on the TV after a device change, « Puis, sur
  Spotify » shows the real queue, and the full screen takes the cover's
  colours (needs CORS on Spotify's images, else a neutral sage background).
- Known limit: if songs are skipped very fast from another device's remote,
  a song of « your » queue can come after a playlist song instead of before.
- Dec 6 2026: a tapped song often did not play. Queue jumps now find the
  song by its uri, and with shuffle on a start at a song goes shuffle off →
  play at the song → shuffle on (Spotify can ignore the start song while
  shuffling). To confirm on the Pi.
- Spotify's `GET /me/player/queue` loops a short queue (the same few songs
  over and over, even with repeat off): « Puis, sur Spotify » stops at the
  first song already shown. It may still show fewer songs than will play.

## Closed

### SPOTIFY-001 New music features not yet tried with the real Spotify account
- The Music tab now lists « Mes albums », « Mes artistes », « Mes titres likés »
  and opens playlists / albums / artists. Tested in demo mode only.
- Needs two new Spotify permissions (`user-library-read`, `user-follow-read`):
  the V1 login on the Pi lacks them, so those three lists show « Se reconnecter
  à Spotify » until the user logs in again once (Playlists keep working).
- Spotify's February 2026 restrictions: an artist's « Titres populaires » may no
  longer be served (the artist page then shows only albums), and tracks of
  playlists the user does not own may be refused (message shown). To check on the Pi.
- « ♥ » on the playing track (Music screen) saves it to « Titres likés » through
  `PUT/DELETE /me/library` (the Feb 2026 replacement of `/me/tracks`). Needs
  `user-library-modify`: with an older login, tapping the heart says so and
  opens the Spotify login once.
- Volume is now sent while sliding (at most every 150 ms). If Spotify answers
  429 (rate limit) on the Pi, raise the interval in music.js.
- **Closed Dec 5 2026:** confirmed by the user on the Pi after logging in again: albums, artists, liked songs, ♥ and live volume all work.

### DEPLOY-001 Migration not yet run on the real Pi
- `scripts/migrate-from-v1.sh` passes on a fake Pi laid out like the real one
  (V1 is a plain git clone in `~/devel/Kitchen-dashboard`, no services, no
  deploy repository, started at login): success, idempotent second run,
  automatic return to V1 when V2 cannot start.
- How V1 starts at login on the real Pi is not confirmed: the script turns off
  any autostart/labwc/wayfire/crontab entry naming the folder. If V1 still
  starts after the reboot, it comes from somewhere else (to find). The Wayland kiosk and the
  hook are only tested for syntax: to confirm on the Pi.
- Mouse cursor: `unclutter` only works on X11. On Wayland it may stay visible
  until the first touch; to check on the screen.
- **Closed Dec 5 2026:** migration run on the real Pi; V2 runs as the `kitchen-backend` and `kitchen-kiosk` services and is deployed with `git push pi master`.

### RISK-002 Spotify sound on the Pi never confirmed
- From V1: Web Playback SDK needs Widevine; never heard on the Pi.
- V2 direction: test P2 on the Pi. Keep the in-page SDK if sound works,
  otherwise librespot/Raspotify + Web API (ADR-002).
- **Closed Dec 5 2026:** the user hears Spotify on the Pi with the in-page Web Playback SDK; librespot not needed (ADR-002 accepted).

### RISK-001 Third-party recipe sites cannot be framed
- From V1: the iframe webview is blocked by `X-Frame-Options` on Google,
  Marmiton, 750g.
- V2 direction (user's choice): no webview at all. The Pi searches Marmiton /
  750g and extracts the recipe (schema.org data), the dashboard shows it as
  text (ADR-001). Automated tests pass on real saved pages; **needs
  `check-sites.py` and checklist P1 on the Pi against the live sites**.
- **Closed Dec 5 2026:** used daily on the Pi against the live sites (search, links from Journal des Femmes and CuisineAZ, saving).

### DESIGN-001 Zen redesign in blocks (Dec 2026)
The tab bar, the music bubble and the background photo are gone: the home is a
board of blocks, other screens are pushed with a back button (see docs/design.md).
Adds cooking mode and timers. Entries below that mention the bubble or the
background photo describe the old design.

### KIOSK-001 Opening the browser on the Pi made the kiosk open a tab every few seconds
- The kiosk used the normal Chromium profile. With the browser already open,
  the kiosk's Chromium handed the URL to it (new tab) and exited; systemd
  restarted it every 5 s. The kiosk now has its own profile
  (`~/.config/kitchen-kiosk-chromium`), so both run side by side.

### TOUCH-001 Lists did not scroll with a finger on the Pi
- On the Pi the touch screen can reach Chromium as a mouse (X11/XWayland, or
  touch not recognised), and a mouse drag does not scroll a page. Fixed by
  `js/dragscroll.js`: dragging any `.scroll` list with a "mouse" scrolls it,
  with momentum, and does not open the card it started on. Real touch keeps
  Chromium's own scrolling. Tested both ways in e2e.

### RISK-003 Background photo missing
- V1 photo added as `src/frontend/assets/background.jpg`, resized from 2340×1560 to
  1600×1067 (lighter to decode on the Pi, still sharp at 800×480).

### BUG-001 Tapping the music bubble opens the Music tab
- Fixed by design in V2: the bubble is its own `<button>`, no code path from
  it reaches navigation, front end served with `no-cache` (stale JS was a
  suspect in V1). Proven by « BUG-001 » tests: 30 touch taps including the
  edge next to the Musique tab, on every tab. To confirm on the Pi's screen.

### KB-001 Field hidden when the keyboard is reopened quickly
- Found by the tests: reopening the keyboard during the close animation
  measured the field mid-animation and did not lift it. Fixed in
  `keyboard.js` (measure without the current transform); covered by
  « C5: reopening the keyboard right after closing it ».
