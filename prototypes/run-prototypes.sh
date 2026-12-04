#!/usr/bin/env bash
# Run the two V2 risk prototypes on the Raspberry Pi.
#
#   bash prototypes/run-prototypes.sh            # V1 must not be using port 5000
#   bash prototypes/run-prototypes.sh --stop-v1  # stops the V1 services, restarts them on exit
#   bash prototypes/run-prototypes.sh --kiosk    # full-screen kiosk instead of an app window
#
# Reuses the V1 .env and Spotify tokens (read-only for .env), so nothing has to be
# configured again. Override with ENV_FILE=... and SPOTIFY_TOKENS_FILE=...
# The recipe prototype downloads recipe pages from the Pi itself: run
#   prototypes/.venv/bin/python prototypes/check-sites.py   to test sites without the UI.
# Can be started over SSH: it finds the Pi's Wayland/X11 session by itself.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
V1_DIR="/home/pi/devel/kitchen-dashboard"
ENV_FILE="${ENV_FILE:-$V1_DIR/.env}"
export SPOTIFY_TOKENS_FILE="${SPOTIFY_TOKENS_FILE:-$V1_DIR/data/spotify_tokens.json}"
URL="http://127.0.0.1:5000/"

STOP_V1=0; KIOSK=0
for arg in "$@"; do
  case "$arg" in
    --stop-v1) STOP_V1=1 ;;
    --kiosk) KIOSK=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }

# --- configuration from V1 (never modified) ---------------------------------
if [ -f "$ENV_FILE" ]; then
  say "Loading $ENV_FILE"
  set -a; # shellcheck disable=SC1090
  . "$ENV_FILE"; set +a
else
  say "No .env at $ENV_FILE: recipe prototype works, Spotify prototype will say keys are missing."
fi

# --- port 5000 ------------------------------------------------------------------
port_busy() { (exec 3<>/dev/tcp/127.0.0.1/5000) 2>/dev/null; }
RESTART_V1=0
if port_busy; then
  if [ "$STOP_V1" = 1 ]; then
    say "Stopping V1 services (they will be restarted when this script exits)"
    sudo systemctl stop kitchen-kiosk kitchen-backend
    RESTART_V1=1
    sleep 1
  else
    echo "Port 5000 is used (probably the V1 backend). Re-run with --stop-v1," >&2
    echo "or stop it yourself: sudo systemctl stop kitchen-kiosk kitchen-backend" >&2
    exit 1
  fi
fi

# --- python deps (own venv, separate from V1) -------------------------------------
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || { echo "Python 3.10+ required" >&2; exit 1; }
VENV="$HERE/.venv"
if [ ! -x "$VENV/bin/python" ]; then
  say "Creating $VENV"
  python3 -m venv "$VENV"
fi
"$VENV/bin/pip" install --quiet -r "$HERE/requirements.txt"

# --- Widevine ------------------------------------------------------------------
if command -v dpkg >/dev/null; then
  if dpkg -s libwidevinecdm0 >/dev/null 2>&1; then
    say "libwidevinecdm0 installed"
  else
    say "libwidevinecdm0 NOT installed: Spotify cannot play. Install with: sudo apt install libwidevinecdm0"
  fi
fi

# --- graphical session (works from SSH too) -------------------------------------
RUNTIME="/run/user/$(id -u)"
if [ -z "${WAYLAND_DISPLAY:-}" ] && [ -z "${DISPLAY:-}" ]; then
  if ls "$RUNTIME"/wayland-* >/dev/null 2>&1; then
    export XDG_RUNTIME_DIR="$RUNTIME"
    WAYLAND_DISPLAY="$(basename "$(ls "$RUNTIME"/wayland-[0-9] 2>/dev/null | head -1)")"
    export WAYLAND_DISPLAY
    say "Using Wayland session $WAYLAND_DISPLAY"
  else
    export DISPLAY=:0
    say "Using X11 display :0"
  fi
fi

CHROMIUM="$(command -v chromium-browser || command -v chromium || true)"
[ -n "$CHROMIUM" ] || { echo "Chromium not found: sudo apt install chromium-browser" >&2; exit 1; }

# --- start ---------------------------------------------------------------------------
FLASK_PID=""; CHROME_PID=""
cleanup() {
  [ -n "$CHROME_PID" ] && kill "$CHROME_PID" 2>/dev/null || true
  [ -n "$FLASK_PID" ] && kill "$FLASK_PID" 2>/dev/null || true
  if [ "$RESTART_V1" = 1 ]; then
    say "Restarting V1 services"
    sudo systemctl start kitchen-backend kitchen-kiosk || true
  fi
}
trap cleanup EXIT INT TERM

say "Starting prototype server on $URL"
"$VENV/bin/python" "$HERE/server/proto_server.py" &
FLASK_PID=$!
for _ in $(seq 1 30); do
  curl -fsS "${URL}api/health" >/dev/null 2>&1 && break
  sleep 0.25
done
curl -fsS "${URL}api/health" >/dev/null || { echo "Server did not start" >&2; exit 1; }

PROFILE="$HERE/.proto-data/chromium-profile"   # own profile: never touches the V1 kiosk one
mkdir -p "$PROFILE"
FLAGS=(
  --user-data-dir="$PROFILE"
  --ozone-platform-hint=auto
  --touch-events=enabled --disable-pinch --overscroll-history-navigation=0
  --autoplay-policy=no-user-gesture-required
  --no-first-run --noerrdialogs --disable-infobars --disable-session-crashed-bubble
  --window-size=800,480 --window-position=0,0
)
if [ "$KIOSK" = 1 ]; then FLAGS+=(--kiosk "$URL"); else FLAGS+=(--app="$URL"); fi

say "Opening Chromium ($CHROMIUM). Ctrl+C to stop."
"$CHROMIUM" "${FLAGS[@]}" >/dev/null 2>&1 &
CHROME_PID=$!
wait "$CHROME_PID" || true
