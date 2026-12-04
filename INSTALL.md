# Install and run

Python 3.10+ is required (Raspberry Pi OS Bookworm has 3.11; macOS's own
`python3` is 3.9, too old: install a recent one, e.g. `brew install python@3.13`).

## On the Mac (development)

```bash
bash scripts/run.sh --demo
```

Creates `.venv/`, installs `requirements.txt`, starts the app on
`http://127.0.0.1:5050` (5000 is taken by AirPlay on macOS) and opens an
800×480 Chrome window. `--demo` plays fake music so the bubble and the mini
player can be tried without Spotify.

Real Spotify on the Mac would need the keys in a local `.env` and a redirect
URI on port 5050 added in the Spotify dashboard. Not needed: test Spotify on the Pi.

## On the Pi (manual run, V1 stays installed)

The kiosk install, the deploy hook and the V1 → V2 migration come in step 5.
Until then, to try V2 on the Pi without touching V1:

```bash
# from the Mac, in this repository
rsync -a --delete --exclude .venv --exclude data --exclude node_modules --exclude .env \
  ./ pi@raspberrypi.local:devel/kitchen-dashboard-v2/
ssh pi@raspberrypi.local
  sudo systemctl stop kitchen-kiosk kitchen-backend          # frees port 5000
  cd ~/devel/kitchen-dashboard-v2
  ln -sf ~/devel/kitchen-dashboard/.env .env                 # reuse the V1 keys (read only)
  mkdir -p data && cp ~/devel/kitchen-dashboard/data/spotify_tokens.json data/   # V1 Spotify login
  bash scripts/run.sh                                        # from the Pi's desktop, or with DISPLAY set
  # when done: Ctrl+C, then  sudo systemctl start kitchen-backend kitchen-kiosk
```

Favourites start empty in this test copy (`data/dashboard.db` is created). To
see the V1 favourites, copy `~/devel/kitchen-dashboard/data/dashboard.db` too:
V2 upgrades it in place (two columns added, nothing removed).

Spotify needs Widevine in Chromium: `sudo apt install libwidevinecdm0` if the
« Kitchen Dashboard » device does not appear in the phone's Spotify app.

## Tests

```bash
python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest
cd tests && npm install && npx playwright install chromium && cd ..
bash tests/run-tests.sh
```

## Configuration (.env)

Same names as V1, see `.env.example`. New in V2: `KD_DEMO=1` (fake music),
`HOST` (default `127.0.0.1`; `0.0.0.0` to open the app from a phone on the
network), `PORT` (default 5000).
