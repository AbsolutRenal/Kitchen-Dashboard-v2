#!/usr/bin/env bash
# Starts Chromium in kiosk mode on the Pi's screen. Run by kitchen-kiosk.service.
# Works with the Wayland desktop of Raspberry Pi OS Bookworm (labwc / wayfire)
# and with X11. Uses 127.0.0.1, not localhost (Spotify login, rule C18).
set -u
URL="http://127.0.0.1:5000/"
RUNTIME="/run/user/$(id -u)"

# 1. Wait for the desktop session (up to 2 minutes after boot).
for _ in $(seq 1 120); do
  if ls "$RUNTIME"/wayland-[0-9] >/dev/null 2>&1 || [ -S /tmp/.X11-unix/X0 ]; then break; fi
  sleep 1
done
if ls "$RUNTIME"/wayland-[0-9] >/dev/null 2>&1; then
  export XDG_RUNTIME_DIR="$RUNTIME"
  WAYLAND_DISPLAY="$(basename "$(ls "$RUNTIME"/wayland-[0-9] | head -1)")"
  export WAYLAND_DISPLAY
  OZONE=(--ozone-platform=wayland)
else
  export DISPLAY=:0 XAUTHORITY="$HOME/.Xauthority"
  OZONE=(--ozone-platform=x11)
  command -v unclutter >/dev/null && { unclutter -idle 0.1 -root & }
fi

# 2. Wait for the backend.
for _ in $(seq 1 60); do curl -fsS "${URL}api/health" >/dev/null 2>&1 && break; sleep 1; done

CHROMIUM="$(command -v chromium-browser || command -v chromium)"
# Own profile: if the normal browser is open, a Chromium started on the same
# profile only opens a tab in it and exits at once, and systemd starts it again
# every few seconds (a new tab each time). A separate profile is a separate
# browser, so the kiosk and the normal browser never mix.
PROFILE="$HOME/.config/kitchen-kiosk-chromium"
mkdir -p "$PROFILE"
# Kiosk restarts must not show the "restore pages?" bubble.
PREFS="$PROFILE/Default/Preferences"
[ -f "$PREFS" ] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' "$PREFS"

exec "$CHROMIUM" "${OZONE[@]}" --user-data-dir="$PROFILE" --kiosk "$URL" \
  --noerrdialogs --disable-infobars --disable-session-crashed-bubble --disable-restore-session-state \
  --no-first-run --touch-events=enabled --disable-pinch --overscroll-history-navigation=0 \
  --autoplay-policy=no-user-gesture-required --check-for-update-interval=31536000 \
  --window-size=800,480 --window-position=0,0
