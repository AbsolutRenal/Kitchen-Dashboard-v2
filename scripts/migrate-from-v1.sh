#!/usr/bin/env bash
# Replaces Kitchen Dashboard V1 by V2 on the Pi, in the same folder, keeping
# .env and data/ exactly as they are (V1 doc, section 10).
#
#   bash migrate-from-v1.sh --dry-run   # show what would be done, change nothing
#   bash migrate-from-v1.sh             # do it
#
# Before: push V2 to the Pi's bare repository (see INSTALL.md, "Replace V1").
# What it does:
#   1. checks the prerequisites (V2 pushed, Python 3.10+, Chromium)
#   2. stops the app, archives V1 (code + data, without .venv) AND the system
#      files it replaces (services, sudoers rule, git hook)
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
APP_DIR="${APP_DIR:-$HOME/devel/kitchen-dashboard}"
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
[ -d "$GIT_DIR" ] || fail "No bare repository at $GIT_DIR (push V2 first, see INSTALL.md)"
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

# ------------------------------------------------------------- 2. stop + backup
say "Stopping the app"
run $SUDO systemctl stop kitchen-kiosk kitchen-backend || true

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
  $SUDO systemctl daemon-reload || true
  $SUDO systemctl start kitchen-backend kitchen-kiosk || true
  fail "V2 did not start. V1 is back. Archives: $ARCHIVE ${SYS_ARCHIVE}"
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
  if ! curl -fs --retry 20 --retry-delay 1 --retry-connrefused "$HEALTH_URL" >/dev/null; then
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
echo "  Logs: journalctl -u kitchen-backend -f    Deploy from the Mac: git push pi master"
