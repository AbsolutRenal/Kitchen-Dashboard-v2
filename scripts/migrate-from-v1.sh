#!/usr/bin/env bash
# Replaces Kitchen Dashboard V1 by V2 on the Pi, in the same folder, keeping
# .env and data/ exactly as they are (V1 doc, section 10).
#
#   bash migrate-from-v1.sh --dry-run   # show what would be done, change nothing
#   bash migrate-from-v1.sh             # do it
#
# Before: push V2 to the Pi's bare repository (see INSTALL.md, "Replace V1").
# The V1 folder is found by itself (~/devel/Kitchen-dashboard or
# ~/devel/kitchen-dashboard); V2 takes its place, in the same folder.
# What it does:
#   1. checks the prerequisites (V2 pushed, Python 3.10+, Chromium)
#   2. stops the app (services, or V1 processes started by hand / at login),
#      archives V1 (code + data + .git, without .venv), the system files it
#      replaces (services, sudoers rule, git hook) and turns off V1's own
#      start at login (autostart, labwc, wayfire, cron), with a backup
#   3. replaces the code with V2, puts .env and data/ back untouched, adds to
#      .env the V2 variables it lacks (empty, existing values never changed)
#   4. new .venv, new services (Wayland-ready kiosk), sudoers rule, git hook
#   5. starts the backend, checks /api/health; if it fails, restores V1
#      automatically (code, data, services, hook) and restarts it.
# Safe to run again (each run makes its own archive).
set -euo pipefail

# Run it as the Pi user that owns the app (not root). Paths follow that user's
# home folder: the V1 doc said /home/pi, but the user may have another name.
KD_USER="${KD_USER:-$(id -un)}"
if [ -z "${APP_DIR:-}" ]; then   # V1 folder: keep its exact name (the real Pi has a capital K)
  APP_DIR="$HOME/devel/kitchen-dashboard"
  for d in "$HOME/devel/Kitchen-dashboard" "$HOME/devel/kitchen-dashboard"; do
    [ -d "$d" ] && { APP_DIR="$d"; break; }
  done
fi
GIT_DIR="${KD_GIT_DIR:-$HOME/repos/kitchen-dashboard.git}"   # not named GIT_DIR in the environment: git reads that
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
ETC="${ETC:-/etc}"                       # overridable for tests only
SUDO="${SUDO-sudo}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:5000/api/health}"
BRANCH=master
KEEP=(".env" "data")
STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="$BACKUP_DIR/kitchen-dashboard-v1-$STAMP.tar.gz"
SYS_ARCHIVE="$BACKUP_DIR/kitchen-dashboard-v1-$STAMP-system.tar.gz"
AUTO_ARCHIVE="$BACKUP_DIR/kitchen-dashboard-v1-$STAMP-autostart.tar.gz"
SYSTEM_FILES=(
  "$ETC/systemd/system/kitchen-backend.service"
  "$ETC/systemd/system/kitchen-kiosk.service"
  "$ETC/sudoers.d/kiosk-deploy"
  "$GIT_DIR/hooks/post-receive"
)

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
say()  { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m!!!\033[0m %s\n' "$*" >&2; exit 1; }
run()  { echo "  + $*"; [ "$DRY" = 1 ] || "$@"; }

# ------------------------------------------------------------- 1. prerequisites
say "Checking prerequisites"
[ "$(id -u)" != 0 ] || [ -n "${KD_ALLOW_ROOT:-}" ] || fail "Run as your normal user (not root / sudo): it uses sudo itself when needed"
echo "  user: $KD_USER   app: $APP_DIR   repo: $GIT_DIR"
[ -d "$GIT_DIR" ] || fail "No bare repository at $GIT_DIR. On the Pi: git init --bare -b master $GIT_DIR ; then from the Mac: git push --force pi master"
git --git-dir="$GIT_DIR" rev-parse --verify -q "$BRANCH" >/dev/null \
  || fail "Branch $BRANCH not in $GIT_DIR: run 'git push --force pi master' from the Mac first"
git --git-dir="$GIT_DIR" cat-file -e "$BRANCH:src/backend/app.py" 2>/dev/null \
  || fail "$BRANCH in $GIT_DIR is not V2 (no src/backend/app.py)"
echo "  V2 to install: $(git --git-dir="$GIT_DIR" log -1 --format='%h %s' "$BRANCH")"
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || fail "Python 3.10+ required"
command -v chromium-browser >/dev/null || command -v chromium >/dev/null || say "Chromium not found: the kiosk will not start (sudo apt install chromium-browser)"
command -v curl >/dev/null || fail "curl required (sudo apt install curl)"
[ -f "$APP_DIR/.env" ] && echo "  .env found: kept as is" || say "No $APP_DIR/.env: Spotify will show « non configuré »"
[ -d "$APP_DIR/data" ] && echo "  data/ found: kept as is ($(ls "$APP_DIR/data" | tr '\n' ' '))"
[ "$DRY" = 1 ] && say "DRY RUN: nothing below is executed"

# V1 start at login: anything in the session autostart files or crontab that
# names the app folder. It must not start V1 again at the next boot (port 5000).
APP_NAME="$(basename "$APP_DIR")"
APP_PORT="$(printf '%s' "$HEALTH_URL" | sed -E 's|^[a-z]+://[^/:]+:([0-9]+).*|\1|')"
AUTO_FILES=()
for f in "$HOME"/.config/autostart/*.desktop "$HOME/.config/labwc/autostart" \
         "$HOME/.config/wayfire.ini" "$HOME"/.config/lxsession/*/autostart; do
  [ -f "$f" ] && grep -qiF "$APP_NAME" "$f" && AUTO_FILES+=("$f")
done
CRON_V1=""
if command -v crontab >/dev/null && crontab -l 2>/dev/null | grep -v '^\s*#' | grep -qiF "$APP_NAME"; then CRON_V1=1; fi
# V1 processes running now: their folder or command line is in the app folder.
v1_pids() {
  local pid cwd
  for pid in $(pgrep -u "$(id -u)" . 2>/dev/null); do
    [ "$pid" = $$ ] || [ "$pid" = "$PPID" ] && continue
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    case "$cwd" in "$APP_DIR"|"$APP_DIR"/*) echo "$pid"; continue ;; esac
    tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -qF "$APP_DIR/" && echo "$pid"
  done
  # whatever of ours listens on the app port (V1 started some other way)
  local hex inodes fd
  hex="$(printf ':%04X' "$APP_PORT")"
  inodes="$(awk -v p="$hex" '$4 == "0A" && substr($2, length($2) - 4) == p { print $10 }' /proc/net/tcp /proc/net/tcp6 2>/dev/null)"
  [ -n "$inodes" ] || return 0
  local ino
  for fd in /proc/[0-9]*/fd/*; do
    ino="$(readlink "$fd" 2>/dev/null | sed -n 's/^socket:\[\([0-9]*\)\]$/\1/p')"
    [ -n "$ino" ] || continue
    case " $(echo $inodes) " in *" $ino "*)
      pid="${fd#/proc/}"; pid="${pid%%/*}"; [ "$pid" = $$ ] || echo "$pid" ;;
    esac
  done 2>/dev/null
  return 0
}
for f in "${AUTO_FILES[@]}"; do echo "  V1 starts at login from: $f (will be turned off)"; done
[ -n "$CRON_V1" ] && echo "  V1 starts from crontab (line will be commented out)"
V1_PIDS="$(v1_pids | sort -u | tr '\n' ' ')"
[ -n "${V1_PIDS// }" ] && echo "  V1 running now (pids $V1_PIDS): will be stopped"

# ------------------------------------------------------------- 2. stop + backup
say "Stopping the app"
run $SUDO systemctl stop kitchen-kiosk kitchen-backend || true
if [ -n "${V1_PIDS// }" ]; then
  run kill $V1_PIDS || true
  [ "$DRY" = 1 ] || { sleep 2; P="$(v1_pids | sort -u | tr '\n' ' ')"; [ -z "${P// }" ] || kill -9 $P 2>/dev/null || true; }
fi

say "Archiving V1 to $ARCHIVE"
run mkdir -p "$BACKUP_DIR"
if [ -d "$APP_DIR" ]; then
  run tar --exclude='.venv' --exclude='venv' -czf "$ARCHIVE" -C "$(dirname "$APP_DIR")" "$(basename "$APP_DIR")"
fi
EXISTING_SYS=()
for f in "${SYSTEM_FILES[@]}"; do [ -e "$f" ] && EXISTING_SYS+=("$f"); done
if [ "${#EXISTING_SYS[@]}" -gt 0 ]; then
  run $SUDO tar -czPf "$SYS_ARCHIVE" "${EXISTING_SYS[@]}"
fi

# Turn off V1's start at login (backup first, restored by restore_v1).
if [ "${#AUTO_FILES[@]}" -gt 0 ] || [ -n "$CRON_V1" ]; then
  say "Turning off V1's start at login (backup: $AUTO_ARCHIVE)"
  if [ "$DRY" = 0 ]; then
    [ -n "$CRON_V1" ] && crontab -l > "$BACKUP_DIR/crontab-v1-$STAMP.txt"
    BK=("${AUTO_FILES[@]}"); [ -n "$CRON_V1" ] && BK+=("$BACKUP_DIR/crontab-v1-$STAMP.txt")
    tar -czPf "$AUTO_ARCHIVE" "${BK[@]}"
  fi
  for f in "${AUTO_FILES[@]}"; do
    case "$f" in
      *.desktop) run mv "$f" "$f.v1-disabled" ;;   # not *.desktop any more: ignored
      *) run sed -i "/^[[:space:]]*#/!{/$(printf '%s' "$APP_NAME" | sed 's/[.[\*^$/]/\\&/g')/I s/^/# off since V2: /}" "$f" ;;
    esac
  done
  if [ -n "$CRON_V1" ] && [ "$DRY" = 0 ]; then
    sed "/^[[:space:]]*#/!{/$(printf '%s' "$APP_NAME" | sed 's/[.[\*^$/]/\\&/g')/I s/^/# off since V2: /}" \
      "$BACKUP_DIR/crontab-v1-$STAMP.txt" > "$BACKUP_DIR/crontab-v2-$STAMP.txt"
    crontab "$BACKUP_DIR/crontab-v2-$STAMP.txt"
  fi
fi

restore_v1() {
  trap - ERR
  say "RESTORING V1"
  $SUDO systemctl stop kitchen-kiosk kitchen-backend 2>/dev/null || true
  if [ -f "$ARCHIVE" ]; then
    rm -rf "$APP_DIR"
    tar -xzf "$ARCHIVE" -C "$(dirname "$APP_DIR")"
    # V1 had no requirements.txt: rebuild its venv with its known packages.
    VENV_NAME=".venv"; [ -d "$APP_DIR/venv" ] && VENV_NAME="venv"
    python3 -m venv "$APP_DIR/$VENV_NAME" && "$APP_DIR/$VENV_NAME/bin/pip" install --quiet flask flask-cors requests || true
  fi
  # Remove the V2 system files, then put back the V1 ones (if V1 had them).
  for f in "${SYSTEM_FILES[@]}"; do $SUDO rm -f "$f"; done
  [ -f "$SYS_ARCHIVE" ] && $SUDO tar -xzPf "$SYS_ARCHIVE"
  # V1's start at login comes back too.
  if [ -f "$AUTO_ARCHIVE" ]; then
    for f in "${AUTO_FILES[@]}"; do rm -f "$f.v1-disabled"; done
    tar -xzPf "$AUTO_ARCHIVE"
    [ -n "$CRON_V1" ] && crontab "$BACKUP_DIR/crontab-v1-$STAMP.txt"
  fi
  $SUDO systemctl daemon-reload || true
  $SUDO systemctl start kitchen-backend kitchen-kiosk 2>/dev/null || true
  fail "V2 did not start. V1 is back (reboot the Pi to start it: sudo reboot). Archives in $BACKUP_DIR"
}

# ------------------------------------------------------------- 3. replace the code
KEEP_TMP="$(mktemp -d)"
say "Setting aside: ${KEEP[*]} (in $KEEP_TMP)"
for item in "${KEEP[@]}"; do
  [ -e "$APP_DIR/$item" ] && run cp -a "$APP_DIR/$item" "$KEEP_TMP/"
done

[ "$DRY" = 1 ] || trap 'restore_v1' ERR

say "Replacing the code with V2 ($BRANCH)"
run rm -rf "$APP_DIR"
run mkdir -p "$APP_DIR"
run git --work-tree="$APP_DIR" --git-dir="$GIT_DIR" checkout -f "$BRANCH"

say "Putting .env and data/ back"
for item in "${KEEP[@]}"; do
  [ -e "$KEEP_TMP/$item" ] && run cp -a "$KEEP_TMP/$item" "$APP_DIR/"
done

say "Adding missing V2 variables to .env (existing values untouched)"
if [ "$DRY" = 0 ]; then
  touch "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
  grep -E '^[A-Z_]+=' "$APP_DIR/.env.example" | cut -d= -f1 | while read -r key; do
    grep -q "^$key=" "$APP_DIR/.env" || { echo "  + $key="; echo "$key=" >> "$APP_DIR/.env"; }
  done
else
  echo "  (dry run) keys of .env.example missing from .env would be appended, empty"
fi

# ------------------------------------------------------------- 4. venv + system files
say "Python packages (new .venv)"
run python3 -m venv "$APP_DIR/.venv"
run "$APP_DIR/.venv/bin/pip" install --quiet --disable-pip-version-check -r "$APP_DIR/requirements.txt"

say "Services, sudoers rule and git hook (for user $KD_USER)"
RENDER="$(mktemp -d)"
render() {   # deploy/ templates use @USER@, @APP_DIR@, @GIT_DIR@
  sed -e "s|@USER@|$KD_USER|g" -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@GIT_DIR@|$GIT_DIR|g" "$APP_DIR/$1" > "$RENDER/$(basename "$1")"
  echo "$RENDER/$(basename "$1")"
}
if [ "$DRY" = 0 ]; then
  BACKEND_UNIT="$(render deploy/systemd/kitchen-backend.service)"
  KIOSK_UNIT="$(render deploy/systemd/kitchen-kiosk.service)"
  SUDOERS="$(render deploy/sudoers/kiosk-deploy)"
  HOOK="$(render deploy/git/post-receive)"
  if command -v visudo >/dev/null; then visudo -cf "$SUDOERS" >/dev/null || fail "sudoers rule invalid"; fi
else
  BACKEND_UNIT=kitchen-backend.service KIOSK_UNIT=kitchen-kiosk.service SUDOERS=kiosk-deploy HOOK=post-receive
fi
run $SUDO install -m 0644 "$BACKEND_UNIT" "$ETC/systemd/system/kitchen-backend.service"
run $SUDO install -m 0644 "$KIOSK_UNIT" "$ETC/systemd/system/kitchen-kiosk.service"
run $SUDO install -m 0440 "$SUDOERS" "$ETC/sudoers.d/kiosk-deploy"
run install -m 0755 "$HOOK" "$GIT_DIR/hooks/post-receive"
run git --git-dir="$GIT_DIR" symbolic-ref HEAD "refs/heads/$BRANCH"
run $SUDO systemctl daemon-reload
run $SUDO systemctl enable kitchen-backend kitchen-kiosk

# ------------------------------------------------------------- 5. start + check
say "Starting the backend"
run $SUDO systemctl start kitchen-backend
if [ "$DRY" = 0 ]; then
  if ! curl -fs --retry 20 --retry-delay 1 --retry-connrefused "$HEALTH_URL" | grep -q '"version": *"2\.'; then
    say "Backend V2 is not answering. Last log lines:"
    $SUDO journalctl -u kitchen-backend -n 20 --no-pager 2>/dev/null || true
    restore_v1
  fi
  echo "  $(curl -fsS "$HEALTH_URL")"
fi
trap - ERR
run $SUDO systemctl start kitchen-kiosk
rm -rf "$KEEP_TMP" "$RENDER"

say "V2 installed in $APP_DIR."
echo "  V1 archive: $ARCHIVE"
if [ "${#EXISTING_SYS[@]}" -gt 0 ]; then echo "  V1 system files: $SYS_ARCHIVE"; fi
if [ -f "$AUTO_ARCHIVE" ]; then echo "  V1 start at login (turned off): $AUTO_ARCHIVE"; fi
echo "  Reboot once to check that everything starts by itself: sudo reboot"
echo "  Logs: journalctl -u kitchen-backend -f    Deploy from the Mac: git push pi master"
