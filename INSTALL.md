# Install and run

Python 3.10+ is required (Raspberry Pi OS Bookworm has 3.11; macOS's own
`python3` is 3.9, too old: install a recent one, e.g. `brew install python@3.13`).

## On the Mac (development)

```bash
bash scripts/run.sh --demo
```

Creates `.venv/`, installs `requirements.txt`, starts the app on
`http://127.0.0.1:5050` (5000 is taken by AirPlay on macOS) and opens an
800×480 Chrome window. `--demo` plays fake music so the player block and the
music strip can be tried without Spotify.

Real Spotify on the Mac would need the keys in a local `.env` and a redirect
URI on port 5050 added in the Spotify dashboard. Not needed: test Spotify on the Pi.

## Replace V1 by V2 on the Pi

The Pi user is `cook` (not `pi` as the V1 doc said); the scripts use the
user that runs them and its home folder. V2 goes in the same folder as V1
(`~/devel/Kitchen-dashboard`, found by itself), and is then deployed with
`git push pi master`. `.env` and `data/` (favourites, Spotify login) are kept
as they are. V1 is archived first (code, data and its `.git`), and restored
automatically if V2 does not start.

The migration also stops V1 if it is running, and turns off how V1 started
at login (desktop autostart, labwc, wayfire, crontab), with a backup, so the
two never fight for port 5000.

From the Mac, in this repository:

```bash
# 1. remote to the Pi's deploy repository (once)
git remote add pi cook@raspberrypi.local:repos/kitchen-dashboard.git 2>/dev/null \
  || git remote set-url pi cook@raspberrypi.local:repos/kitchen-dashboard.git
# 2. create that repository on the Pi (once; V1 had none)
ssh cook@raspberrypi.local 'mkdir -p ~/repos && git init --bare -b master ~/repos/kitchen-dashboard.git'
# 3. send V2 to it
git push --force pi master
# 4. preview (changes nothing), then run the migration on the Pi
ssh -t cook@raspberrypi.local 'git --git-dir=repos/kitchen-dashboard.git show master:scripts/migrate-from-v1.sh > /tmp/migrate.sh && bash /tmp/migrate.sh --dry-run'
ssh -t cook@raspberrypi.local 'bash /tmp/migrate.sh'
# 5. reboot once: the backend and the kiosk must come back by themselves
ssh cook@raspberrypi.local 'sudo reboot'
```

Afterwards, every new version is deployed with `git push pi master`: the hook
checks the code out, updates Python packages when `requirements.txt` changed,
and restarts the backend and the kiosk.

The kiosk (`deploy/kiosk.sh`) waits for the desktop session (Wayland on
Bookworm, or X11) and starts Chromium on `http://127.0.0.1:5000`. The Pi must
log in to the desktop automatically (`sudo raspi-config` → System Options →
Boot / Auto Login → Desktop Autologin).

Going back to V1 by hand: archives are in `~/backups/`
(`kitchen-dashboard-v1-<date>.tar.gz` for the code and data,
`…-system.tar.gz` for the service files, sudoers rule and hook if V1 had
any, `…-autostart.tar.gz` for V1's start at login).

Useful commands on the Pi:

| | |
|---|---|
| Backend logs | `journalctl -u kitchen-backend -f` |
| Restart | `sudo systemctl restart kitchen-backend kitchen-kiosk` |
| Back to the desktop | `sudo systemctl stop kitchen-kiosk` |
| Spotify device missing | `sudo apt install libwidevinecdm0`, then restart the kiosk |

## Tests

```bash
python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest
cd tests && npm install && npx playwright install chromium && cd ..
bash tests/run-tests.sh
bash tests/deploy/test-migration.sh          # migration on a fake Pi
bash tests/deploy/test-migration.sh broken   # automatic return to V1
```

## Configuration (.env)

Same names as V1, see `.env.example`. New in V2: `KD_DEMO=1` (fake music,
weather and ideas), `HOST` (default `127.0.0.1`; `0.0.0.0` to open the app from
a phone on the network), `PORT` (default 5000).

- **Recipe ideas** use `ANTHROPIC_API_KEY` (already in the V1 `.env` names).
  Create a key in the Claude Console (platform.claude.com → API keys) and add
  it to the Pi's `.env` by hand, then `sudo systemctl restart kitchen-backend`.
  Each request costs a few cents (Claude Opus 5.5, low effort). The key is
  optional: without it, the Ideas screen shows a QR code holding the request as
  text: scan it, copy it and paste it in Claude on your phone, answered by your Claude subscription
  (Pro, Max…) at no extra cost; with a key, the 📱 button does the same.
  The API has no credit balance to read: the screen counts what its own
  requests cost this month. Set `KD_AI_CREDIT` to the dollars loaded in the
  Console to also see an estimate of what is left.
- **Weather** needs no key: set `KD_WEATHER_CITY` to your town (default Paris),
  with its department when several towns share the name
  (`KD_WEATHER_CITY=Montreuil en Pas-de-Calais` or `Montreuil (62)`), or
  `KD_WEATHER_LAT` / `KD_WEATHER_LON` for exact coordinates.
- `SPOONACULAR_API_KEY` is kept for compatibility but not used: its recipes
  are in English with US units; ideas come from Claude and open as French
  recipes through the normal search.
