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

## Replace V1 by V2 on the Pi

The Pi user is `cook` (not `pi` as the V1 doc said); the scripts use the
user that runs them and its home folder. V2 goes in the same folder
(`~/devel/kitchen-dashboard`), with the same
services and the same `git push pi master` workflow. `.env` and `data/`
(favourites, Spotify login) are kept as they are. V1 is archived first, and
restored automatically if V2 does not start.

From the Mac, in this repository:

```bash
# 1. remote to the Pi's bare repository (once)
git remote add pi cook@raspberrypi.local:repos/kitchen-dashboard.git
# 2. disable the V1 hook, so the first push does not half-deploy
ssh cook@raspberrypi.local 'chmod -x ~/repos/kitchen-dashboard.git/hooks/post-receive'
# 3. push V2 (history differs from V1, hence --force)
git push --force pi master
# 4. preview, then run the migration on the Pi
ssh -t cook@raspberrypi.local 'git --git-dir=repos/kitchen-dashboard.git show master:scripts/migrate-from-v1.sh > /tmp/migrate.sh && bash /tmp/migrate.sh --dry-run'
ssh -t cook@raspberrypi.local 'bash /tmp/migrate.sh'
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
`…-system.tar.gz` for the service files, sudoers rule and hook).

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

Same names as V1, see `.env.example`. New in V2: `KD_DEMO=1` (fake music),
`HOST` (default `127.0.0.1`; `0.0.0.0` to open the app from a phone on the
network), `PORT` (default 5000).
