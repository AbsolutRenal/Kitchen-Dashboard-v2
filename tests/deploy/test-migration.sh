#!/usr/bin/env bash
# Runs scripts/migrate-from-v1.sh against a fake Pi in a temp folder, laid out
# like the real one: V1 is a plain git clone in ~/devel/Kitchen-dashboard
# (capital K) with .env and data/ (V1 database, Spotify tokens), started at
# login (autostart .desktop, labwc autostart, crontab) and running now; no
# systemd services, no deploy hook. A fresh bare repository gets V2 pushed.
# systemctl/journalctl are stubs: "start kitchen-backend" really starts the
# installed backend on a test port, so the health check is real.
#
#   bash tests/deploy/test-migration.sh          # migration succeeds, V1 data kept
#   bash tests/deploy/test-migration.sh broken   # V2 that cannot start: V1 must come back
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MODE="${1:-ok}"
T="$(mktemp -d)"
PORT=$((5100 + RANDOM % 800))
H="$T/home/cook"                       # the Pi user's home; APP_DIR is found by the script
APP_DIR="$H/devel/Kitchen-dashboard"
GIT_DIR="$H/repos/kitchen-dashboard.git"; export KD_GIT_DIR="$GIT_DIR"
BACKUP_DIR="$H/backups"
export ETC="$T/etc"
export SUDO="" KD_USER=cook KD_ALLOW_ROOT=1   # the real Pi user is not "pi"
export HEALTH_URL="http://127.0.0.1:$PORT/api/health"
export PORT KD_TEST_ROOT="$T"
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; FAILED=1; fi; }
FAILED=0

# --- fake V1 install -----------------------------------------------------------
mkdir -p "$APP_DIR/src/frontend/js" "$APP_DIR/data" "$ETC/systemd/system" "$ETC/sudoers.d" \
  "$H/.config/autostart" "$H/.config/labwc"
echo "console.log('V1 app.js')" > "$APP_DIR/src/frontend/js/app.js"
git -C "$APP_DIR" init -q && git -C "$APP_DIR" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "V1"
printf 'SPOTIFY_CLIENT_ID=real-id\nSPOTIFY_CLIENT_SECRET=real-secret\nSPOTIFY_REDIRECT_URI=http://127.0.0.1:5000/api/spotify/callback\nSPOONACULAR_API_KEY=k\nANTHROPIC_API_KEY=a\n' > "$APP_DIR/.env"
echo '{"access_token":"t","refresh_token":"r","expires_at":1}' > "$APP_DIR/data/spotify_tokens.json"
python3 - "$APP_DIR/data/dashboard.db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.executescript("""CREATE TABLE favourites (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT NOT NULL,
  thumbnail TEXT, source TEXT, tag TEXT, emoji TEXT, saved_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO favourites (title, url, source, tag) VALUES ('Blanquette V1', 'https://www.marmiton.org/b.aspx', 'Marmiton', 'Plat');""")
c.commit()
PY
# V1 starts at login (the real way is not known yet: cover the usual ones)
printf '[Desktop Entry]\nType=Application\nExec=%s/start.sh\n' "$APP_DIR" > "$H/.config/autostart/kitchen.desktop"
printf '[Desktop Entry]\nExec=other-app\n' > "$H/.config/autostart/other.desktop"
printf 'other-app &\n%s/start.sh &\n' "$APP_DIR" > "$H/.config/labwc/autostart"
printf '# m h dom mon dow command\n@reboot cd %s && python3 app.py\n0 3 * * * other-job\n' "$APP_DIR" > "$T/crontab"
cp "$T/crontab" "$T/crontab.v1"
# V1 running now (as if started at login)
( cd "$APP_DIR" && exec sleep 600 ) & V1_PID=$!
# V1 backend started from elsewhere, holding the app port: found by the port
( cd "$T" && exec python3 -m http.server --bind 127.0.0.1 "$PORT" >/dev/null 2>&1 ) & V1_WEB=$!

# --- bare repo with V2 pushed (like 'git push --force pi master') --------------
git init -q --bare -b master "$GIT_DIR"; git --git-dir="$GIT_DIR" config receive.shallowUpdate true   # CI clones may be shallow
SRC="$T/src"; git clone -q "$ROOT" "$SRC"
if [ "$MODE" = broken ]; then
  echo "raise SystemExit('broken on purpose')" >> "$SRC/src/backend/config.py"
  git -C "$SRC" -c user.name=t -c user.email=t@t commit -qam "broken V2"
fi
git -C "$SRC" push -q --force "$GIT_DIR" HEAD:master

# --- stubs ---------------------------------------------------------------------
BIN="$T/bin"; mkdir -p "$BIN"
cat > "$BIN/systemctl" <<'EOF'
#!/usr/bin/env bash
# Fake systemctl: only kitchen-backend start/stop does something real.
echo "[systemctl $*]" >> "$KD_TEST_ROOT/systemctl.log"
APP="$KD_TEST_ROOT/home/cook/devel/Kitchen-dashboard"
case "$1" in
  start) [[ " $* " == *" kitchen-backend "* ]] || exit 0
    PY="$APP/.venv/bin/python"; [ -x "$PY" ] || PY="$APP/venv/bin/python"; [ -x "$PY" ] || exit 0
    [ -f "$APP/src/backend/app.py" ] || exit 0       # V1 restored: nothing real to start here
    ( cd "$APP" && KD_DATA_DIR="$APP/data" nohup "$PY" src/backend/app.py >"$KD_TEST_ROOT/backend.log" 2>&1 & echo $! > "$KD_TEST_ROOT/backend.pid" ) ;;
  stop) [ -f "$KD_TEST_ROOT/backend.pid" ] && kill "$(cat "$KD_TEST_ROOT/backend.pid")" 2>/dev/null; rm -f "$KD_TEST_ROOT/backend.pid" ;;
esac
exit 0
EOF
printf '#!/bin/sh\ncat "$KD_TEST_ROOT/backend.log" 2>/dev/null | tail -5\n' > "$BIN/journalctl"
cat > "$BIN/crontab" <<'EOF'
#!/bin/sh
case "$1" in -l) cat "$KD_TEST_ROOT/crontab" ;; -) cat > "$KD_TEST_ROOT/crontab" ;; *) cp "$1" "$KD_TEST_ROOT/crontab" ;; esac
EOF
chmod +x "$BIN"/*
export PATH="$BIN:$PATH"
trap '[ -f "$T/backend.pid" ] && kill "$(cat "$T/backend.pid")" 2>/dev/null; kill $V1_PID $V1_WEB 2>/dev/null; true' EXIT
migrate() { HOME="$H" bash "$ROOT/scripts/migrate-from-v1.sh" "$@"; }

# --- dry run changes nothing ------------------------------------------------------
snap() { (find "$T/home" "$ETC" -path "$GIT_DIR" -prune -o -print | sort; cat "$T/crontab" "$H/.config/labwc/autostart") | md5sum; }
before="$(snap)"
migrate --dry-run > "$T/dry.log" 2>&1
check "dry run exits 0" "true"
check "dry run finds V1 folder with capital K" "grep -q 'app: $APP_DIR ' $T/dry.log"
check "dry run reports V1 start at login" "grep -q 'autostart/kitchen.desktop' $T/dry.log && grep -q crontab $T/dry.log"
check "dry run reports running V1" "grep -q 'V1 running now (pids.*$V1_PID' $T/dry.log && grep -q \"pids.*$V1_WEB\" $T/dry.log"
check "dry run has no error lines" "! grep -q 'Aucun fichier\\|No such file' $T/dry.log"
check "dry run changes nothing" "[ \"\$(snap)\" = \"$before\" ] && kill -0 $V1_PID"

# --- real run -----------------------------------------------------------------------
set +e
migrate > "$T/run.log" 2>&1
STATUS=$?
set -e
echo "--- migration output (last lines)"; tail -8 "$T/run.log"; echo "---"

check "V1 archive created" "ls $BACKUP_DIR/kitchen-dashboard-v1-*[0-9].tar.gz >/dev/null"
check "V1 archive has its .git" "tar -tzf $BACKUP_DIR/kitchen-dashboard-v1-*[0-9].tar.gz | grep -q 'Kitchen-dashboard/.git/HEAD'"
check "no system archive (V1 had no services)" "! ls $BACKUP_DIR/*-system.tar.gz 2>/dev/null"
check "V1 start at login archived" "ls $BACKUP_DIR/kitchen-dashboard-v1-*-autostart.tar.gz >/dev/null"
check "running V1 stopped" "! kill -0 $V1_PID 2>/dev/null"
check "V1 on the app port stopped" "! kill -0 $V1_WEB 2>/dev/null"
check ".env values unchanged" "grep -q '^SPOTIFY_CLIENT_SECRET=real-secret$' $APP_DIR/.env"
check "Spotify tokens kept" "grep -q refresh_token $APP_DIR/data/spotify_tokens.json"
check "V1 favourite kept" "python3 -c \"import sqlite3;exit(0 if sqlite3.connect('$APP_DIR/data/dashboard.db').execute('select count(*) from favourites where title=\\'Blanquette V1\\'').fetchone()[0]==1 else 1)\""

if [ "$MODE" = ok ]; then
  check "migration succeeded" "[ $STATUS -eq 0 ]"
  check "V2 code in place" "[ -f $APP_DIR/src/backend/app.py ]"
  check "V1 leftovers removed" "[ ! -f $APP_DIR/src/frontend/js/app.js ]"
  check ".env completed with KD_DEMO" "grep -q '^KD_DEMO=$' $APP_DIR/.env"
  check ".env not duplicated" "[ \$(grep -c '^SPOTIFY_CLIENT_ID=' $APP_DIR/.env) -eq 1 ]"
  check "V2 backend answers" "curl -fsS $HEALTH_URL | grep -q '2.0'"
  check "V1 favourite served by V2" "curl -fsS http://127.0.0.1:$PORT/api/favourites | grep -q 'Blanquette V1'"
  check "database upgraded (recipe_json)" "python3 -c \"import sqlite3;c=[r[1] for r in sqlite3.connect('$APP_DIR/data/dashboard.db').execute('pragma table_info(favourites)')];exit(0 if 'recipe_json' in c else 1)\""
  check "V2 services installed" "grep -q 'Kitchen Dashboard V2' $ETC/systemd/system/kitchen-kiosk.service"
  check "services run as the real user" "grep -q '^User=cook$' $ETC/systemd/system/kitchen-backend.service"
  check "services use the real app folder" "grep -q '^ExecStart=$APP_DIR/.venv/bin/python' $ETC/systemd/system/kitchen-backend.service"
  check "no placeholder left" "! grep -rq '@USER@\\|@APP_DIR@\\|@GIT_DIR@' $ETC $GIT_DIR/hooks/post-receive"
  check "sudoers for the real user" "grep -q '^cook ALL=' $ETC/sudoers.d/kiosk-deploy"
  check "hook deploys to the real folder" "grep -q 'DEPLOY_DIR=\"$APP_DIR\"' $GIT_DIR/hooks/post-receive"
  check "sudoers allows kiosk restart" "grep -q 'restart kitchen-kiosk' $ETC/sudoers.d/kiosk-deploy"
  check "V2 hook installed" "grep -q 'restarts the backend AND the kiosk' $GIT_DIR/hooks/post-receive"
  check "kiosk started" "grep -q 'start kitchen-kiosk' $T/systemctl.log"
  check "same folder kept (capital K)" "[ -f $APP_DIR/src/backend/app.py ] && [ ! -e $H/devel/kitchen-dashboard ]"
  check "V1 autostart entry off" "[ ! -e $H/.config/autostart/kitchen.desktop ] && [ -f $H/.config/autostart/kitchen.desktop.v1-disabled ]"
  check "other autostart entry untouched" "[ -f $H/.config/autostart/other.desktop ]"
  check "labwc V1 line off, others kept" "grep -q '^# off since V2: .*start.sh' $H/.config/labwc/autostart && grep -q '^other-app &' $H/.config/labwc/autostart"
  check "crontab V1 line off, others kept" "grep -q '^# off since V2: @reboot' $T/crontab && grep -q '^0 3 \\* \\* \\* other-job' $T/crontab"
  migrate > "$T/run2.log" 2>&1 && R2=0 || R2=$?
  check "second run is safe (idempotent)" "[ $R2 -eq 0 ] && grep -q 'Blanquette V1' <(curl -fsS http://127.0.0.1:$PORT/api/favourites)"
else
  check "migration reports failure" "[ $STATUS -ne 0 ] && grep -q 'V1 is back' $T/run.log"
  check "V1 code restored" "[ -f $APP_DIR/src/frontend/js/app.js ] && [ ! -f $APP_DIR/src/backend/app.py ]"
  check "V1 .git restored" "git -C $APP_DIR log -1 --format=%s | grep -qx V1"
  check "no V2 services left" "[ ! -e $ETC/systemd/system/kitchen-backend.service ] && [ ! -e $ETC/sudoers.d/kiosk-deploy ]"
  check "no V2 hook left" "[ ! -e $GIT_DIR/hooks/post-receive ]"
  check "V1 autostart entry back" "[ -f $H/.config/autostart/kitchen.desktop ] && [ ! -e $H/.config/autostart/kitchen.desktop.v1-disabled ]"
  check "labwc autostart back" "! grep -q 'off since V2' $H/.config/labwc/autostart"
  check "crontab back" "cmp -s $T/crontab $T/crontab.v1"
  check "says to reboot for V1" "grep -q 'sudo reboot' $T/run.log"
fi
[ "$FAILED" = 0 ] && echo "ALL PASSED ($MODE)" || { echo "SOME FAILED ($MODE) — logs in $T"; exit 1; }
