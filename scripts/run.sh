#!/usr/bin/env bash
# Run Kitchen Dashboard V2 for development, on the Mac or on the Pi.
#
#   bash scripts/run.sh            # app + an 800×480 Chromium/Chrome window
#   bash scripts/run.sh --demo     # fake music, to see the player block and strip without Spotify
#   bash scripts/run.sh --no-browser
#   bash scripts/run.sh --kiosk    # Pi: full screen, no window frame
#   PORT=5050 bash scripts/run.sh  # macOS: port 5000 is taken by AirPlay (default there is 5050)
#
# Reads .env at the repository root if present (never modifies it).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEMO=0; BROWSER=1; KIOSK=0
for arg in "$@"; do
  case "$arg" in
    --demo) DEMO=1 ;;
    --no-browser) BROWSER=0 ;;
    --kiosk) KIOSK=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done
say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }

if [ "$(uname)" = "Darwin" ]; then DEFAULT_PORT=5050; else DEFAULT_PORT=5000; fi
export PORT="${PORT:-$DEFAULT_PORT}"
[ "$DEMO" = 1 ] && export KD_DEMO=1

# Python 3.10+ : pick the newest python3.x available.
PY=""
for c in python3.14 python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$c" >/dev/null && "$c" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then PY="$c"; break; fi
done
[ -n "$PY" ] || { echo "Python 3.10+ required (macOS: brew install python@3.13)" >&2; exit 1; }

if [ ! -x .venv/bin/python ]; then
  say "Creating .venv with $PY"
  "$PY" -m venv .venv
fi
.venv/bin/pip install --quiet --disable-pip-version-check -r requirements.txt

[ -f .env ] || say "No .env: recipes work, Spotify shows « non configuré » (use --demo to see the music UI)."

URL="http://127.0.0.1:$PORT/"
say "Starting the app on $URL"
.venv/bin/python src/backend/app.py &
APP_PID=$!
trap 'kill $APP_PID 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 1 40); do curl -fsS "${URL}api/health" >/dev/null 2>&1 && break; sleep 0.25; done

if [ "$BROWSER" = 1 ]; then
  PROFILE="${TMPDIR:-/tmp}/kd-v2-chrome-profile"
  FLAGS=(--app="$URL" --window-size=800,480 --user-data-dir="$PROFILE" --no-first-run
         --touch-events=enabled --disable-pinch --overscroll-history-navigation=0
         --autoplay-policy=no-user-gesture-required)
  if [ "$(uname)" = "Darwin" ]; then
    if [ -d "/Applications/Google Chrome.app" ]; then open -na "Google Chrome" --args "${FLAGS[@]}"
    else open "$URL"; fi
  else
    # Started over SSH: find the Pi's desktop session (Wayland on Bookworm, else X11).
    RUNTIME="/run/user/$(id -u)"
    if [ -z "${WAYLAND_DISPLAY:-}" ] && [ -z "${DISPLAY:-}" ]; then
      if ls "$RUNTIME"/wayland-[0-9] >/dev/null 2>&1; then
        export XDG_RUNTIME_DIR="$RUNTIME"
        WAYLAND_DISPLAY="$(basename "$(ls "$RUNTIME"/wayland-[0-9] | head -1)")"; export WAYLAND_DISPLAY
      else
        export DISPLAY=:0
      fi
    fi
    [ "$KIOSK" = 1 ] && FLAGS=(--kiosk "$URL" "${FLAGS[@]:1}")
    CHROMIUM="$(command -v chromium-browser || command -v chromium || true)"
    if [ -n "$CHROMIUM" ]; then
      "$CHROMIUM" --ozone-platform-hint=auto --noerrdialogs --disable-infobars "${FLAGS[@]}" >/dev/null 2>&1 &
    else
      say "Chromium not found (sudo apt install chromium-browser): open $URL yourself"
    fi
  fi
fi
say "Ctrl+C to stop."
wait "$APP_PID"
