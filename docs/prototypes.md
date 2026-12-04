# Risk prototypes (step 1 of the V2 plan)

Two throwaway prototypes answer the two risks named in section 13 of the V1
documentation before any real V2 code is written. They live in `prototypes/`
and will be deleted once the decisions (ADR-001, ADR-002) are taken.

| Prototype | Question | Page |
|---|---|---|
| P1 webview | Can we show Google / Marmiton / 750g full screen with a Back / Save bar? | `http://127.0.0.1:5000/` |
| P2 Spotify | Does Chromium on the Pi actually play Spotify sound? | `http://127.0.0.1:5000/spotify` |

Both reuse the V1 configuration and never modify it: same port 5000, same
`.env` (read from `/home/pi/devel/kitchen-dashboard/.env`), same Spotify token
file. Favourites saved by P1 go to a separate test database
(`prototypes/.proto-data/proto.db`), never to the real one.

## Already verified automatically (Chromium, 800×480, touch)

`bash prototypes/tests/run-tests.sh` (with a fake recipe site) checks:

- the extension loads and injects the 52 px bar on third-party pages only;
- the page and its fixed header are pushed below the bar;
- ★ Sauvegarder stores title, image and source from `og:` tags, shows
  « Sauvegardé ! » for 2 s, and does not create duplicates;
- `target="_blank"` and `window.open` stay in the single tab;
- ← Retour comes back to the dashboard, on the screen we left;
- tapping a saved recipe reopens the site with the bar;
- the Spotify page loads without errors, fits 800×480, and reports missing
  Widevine / keys clearly.

What a cloud machine cannot check: real sites (network blocked there), real
Widevine, real sound, the Pi's touch screen. That is the checklist below.

## Run on the Pi

From the laptop, in the repository:

```bash
rsync -a --delete --exclude node_modules --exclude .proto-data --exclude .venv \
  prototypes/ pi@raspberrypi.local:devel/kitchen-v2-prototypes/
ssh -t pi@raspberrypi.local 'bash devel/kitchen-v2-prototypes/run-prototypes.sh --stop-v1'
```

`--stop-v1` stops `kitchen-kiosk` and `kitchen-backend` (port 5000 is needed
for the Spotify callback) and restarts them when you press Ctrl+C. The script
finds the Pi's Wayland or X11 session by itself, so it works over SSH. Add
`--kiosk` for true full screen.

If it says `libwidevinecdm0 NOT installed`: `sudo apt install libwidevinecdm0`
then run again.

## Checklist P1: webview (on the touch screen)

- [ ] « Extension : chargée » is shown at the top.
- [ ] Search « poulet basquaise » → Google results with the bar on top.
- [ ] Google cookie banner can be accepted by tapping.
- [ ] Follow a result to Marmiton: bar still there, site header not hidden.
- [ ] Scroll with the finger: smooth enough, bar stays.
- [ ] ★ Sauvegarder → « ★ Sauvegardé ! » for 2 s.
- [ ] ← Retour → back on the dashboard; the recipe is in « Recettes ».
- [ ] Same on 750g, with a recipe page.
- [ ] Tap a field on a site (e.g. Marmiton search): squeekboard appears?
- [ ] Nothing opens a second window you cannot leave.

## Checklist P2: Spotify sound

- [ ] Widevine ✅
- [ ] Keys ✅ and connected ✅ (uses V1 tokens; otherwise tap « Se connecter »)
- [ ] SDK ✅ « Kitchen Dashboard » ready; it shows on the phone's Spotify app
- [ ] ▶ Jouer sur ce Pi → **sound is heard** from the Pi's speaker
- [ ] Prev / pause / next / volume work
- [ ] While music plays, go to P1 and open a site: the music stops
      (expected with the in-page SDK, see ADR-002). Note how it behaves.

Optional, plan B (ADR-002 option C): install Raspotify on the Pi (its own
install script, see the Raspotify project page), then in P2 the device list
should show the Pi; tap it, music plays, then open a site in P1: **music should
keep playing**.

Report back what passed, what failed, and screenshots or phone photos if
something looks wrong.
