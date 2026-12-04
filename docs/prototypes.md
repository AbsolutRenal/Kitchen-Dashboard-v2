# Prototypes (step 1 of the V2 plan)

Two throwaway prototypes answer the two risks of section 13 of the V1
documentation before the real V2 code is written. They live in `prototypes/`
and will be removed once ADR-001 and ADR-002 are settled.

| Prototype | Question | Page |
|---|---|---|
| P1 recipes | Can the Pi search Marmiton / 750g and show the recipe as clean text inside the dashboard? | `http://127.0.0.1:5000/` |
| P2 Spotify | Does Chromium on the Pi actually play Spotify sound? | `http://127.0.0.1:5000/spotify` |

Both reuse the V1 configuration and never modify it: same port 5000, same
`.env` (read from `/home/pi/devel/kitchen-dashboard/.env`), same Spotify token
file. Favourites saved by P1 go to a separate test database
(`prototypes/.proto-data/proto.db`), never to the real one.

## Already verified automatically

`bash prototypes/tests/run-tests.sh`:

- Extraction on real saved pages of Marmiton, 750g and CuisineAZ (fixtures from
  the recipe-scrapers project, downloaded by `fetch-fixtures.sh`): title,
  times, servings, 11/11 ingredients and steps on Marmiton; 750g's
  « Étape 2 : … » headings become sections; CuisineAZ's bare « Etape 1 » lines
  are dropped; an unknown site with schema.org data still works; a page with
  no recipe data falls back to reader mode.
- Recipe links found with the Marmiton and 750g URL shapes.
- End to end in Chromium at 800×480 with touch: search → cards (one site down
  is reported, the other still shows) → recipe inside the dashboard (never
  leaves the page) → ★ saves the recipe itself → Retour → results → home;
  saved recipe reopens from the database without a new download; columns
  scroll independently; 44 px buttons; no JS errors.
- Spotify page loads, fits 800×480 and reports missing Widevine / keys clearly.

What a cloud machine cannot check: the real sites (network blocked there),
Widevine, sound, the Pi's touch screen.

## Run on the Mac (recipes only)

Needs Python 3.10+ (macOS's own `python3` is 3.9: `brew install python@3.13`).
Port 5000 is taken by AirPlay on macOS, so use 5050. The Spotify page needs the
Pi's keys and will not work here.

```bash
python3.13 -m venv prototypes/.venv
prototypes/.venv/bin/pip install -r prototypes/requirements.txt
PORT=5050 prototypes/.venv/bin/python prototypes/server/proto_server.py
open -na "Google Chrome" --args --app=http://127.0.0.1:5050 --window-size=800,480 --user-data-dir=/tmp/kd-proto-chrome
```

## Run on the Pi

From the laptop, in the repository:

```bash
rsync -a --delete --exclude node_modules --exclude .proto-data --exclude .venv --exclude .fixtures \
  prototypes/ pi@raspberrypi.local:devel/kitchen-v2-prototypes/
ssh -t pi@raspberrypi.local 'bash devel/kitchen-v2-prototypes/run-prototypes.sh --stop-v1'
```

`--stop-v1` stops `kitchen-kiosk` and `kitchen-backend` (port 5000 is needed
for the Spotify callback) and restarts them on Ctrl+C. The script finds the
Pi's Wayland or X11 session by itself, so it works over SSH. Add `--kiosk` for
true full screen.

Quick check of the real sites without the screen (after a first run, which
creates the venv):

```bash
ssh pi@raspberrypi.local 'devel/kitchen-v2-prototypes/.venv/bin/python devel/kitchen-v2-prototypes/check-sites.py "poulet basquaise"'
```

## Checklist P1: recipes (on the touch screen)

- [ ] Search « poulet basquaise »: cards from Marmiton and 750g, with photos.
- [ ] Try 3 or 4 other searches (dessert, végé…): results make sense.
- [ ] Open a Marmiton recipe: photo, times, servings, ingredients, steps.
- [ ] Same with a 750g recipe.
- [ ] Text readable from where you cook; scrolling with the finger is smooth.
- [ ] ★ Sauvegarder → « ★ Sauvegardé ! », then the recipe is in « Recettes ».
- [ ] Unplug the network (or Wi-Fi off), open the saved recipe: still shown.
- [ ] Anything wrongly formatted: note the recipe URL.

## Checklist P2: Spotify sound

- [ ] Widevine ✅ (otherwise `sudo apt install libwidevinecdm0`, run again)
- [ ] Keys ✅ and connected ✅ (uses V1 tokens; otherwise tap « Se connecter »)
- [ ] SDK ✅ « Kitchen Dashboard » ready; it shows on the phone's Spotify app
- [ ] ▶ Jouer sur ce Pi → **sound is heard** from the Pi's speaker
- [ ] Prev / pause / next / volume work
- [ ] While music plays, go to « ← Prototype recettes » and back: note whether
      music continues (it navigates pages in the prototype; in the real V2
      everything is one page)

Report what passed and what failed, with the URL of any recipe that looks wrong.
