#!/usr/bin/env bash
# Runs scripts/migrate-from-v1.sh against a fake Pi in a temp folder:
# a V1 install (code, .env, data/ with a V1 database and Spotify tokens, V1
# service files and hook), and a bare repository with V2 pushed to it.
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
export APP_DIR="$T/home/pi/devel/kitchen-dashboard"
GIT_DIR="$T/home/pi/repos/kitchen-dashboard.git"; export KD_GIT_DIR="$GIT_DIR"
export BACKUP_DIR="$T/home/pi/backups"
export ETC="$T/etc"
export SUDO="" KD_USER=cook KD_ALLOW_ROOT=1   # the real Pi user is not "pi"
export HEALTH_URL="http://127.0.0.1:$PORT/api/health"
export PORT KD_TEST_ROOT="$T"
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; FAILED=1; fi; }
FAILED=0

# --- fake V1 install -----------------------------------------------------------
mkdir -p "$APP_DIR/src/frontend/js" "$APP_DIR/data" "$ETC/systemd/system" "$ETC/sudoers.d" "$BACKUP_DIR"
echo "console.log('V1 app.js')" > "$APP_DIR/src/frontend/js/app.js"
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
echo "[Service] # V1 backend" > "$ETC/systemd/system/kitchen-backend.service"
echo "[Service] # V1 kiosk"   > "$ETC/systemd/system/kitchen-kiosk.service"
echo "pi ALL=(ALL) NOPASSWD: /bin/systemctl restart kitchen-backend" > "$ETC/sudoers.d/kiosk-deploy"

# --- bare repo with V2 pushed (like 'git push --force pi master') --------------
git init -q --bare "$GIT_DIR"; git --git-dir="$GIT_DIR" config receive.shallowUpdate true   # CI clones may be shallow
printf '#!/bin/bash\necho V1 hook\n' > "$GIT_DIR/hooks/post-receive"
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
APP="$KD_TEST_ROOT/home/pi/devel/kitchen-dashboard"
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
chmod +x "$BIN"/*
export PATH="$BIN:$PATH"
trap '[ -f "$T/backend.pid" ] && kill "$(cat "$T/backend.pid")" 2>/dev/null; true' EXIT

# --- dry run changes nothing ------------------------------------------------------
before="$(find "$T/home" "$ETC" -type f -newer "$GIT_DIR/HEAD" | sort | md5sum)"
bash "$ROOT/scripts/migrate-from-v1.sh" --dry-run > "$T/dry.log" 2>&1
check "dry run exits 0" "true"
check "dry run changes nothing" "[ \"\$(find \"$T/home\" \"$ETC\" -type f -newer \"$GIT_DIR/HEAD\" | sort | md5sum)\" = \"$before\" ]"

# --- real run -----------------------------------------------------------------------
set +e
bash "$ROOT/scripts/migrate-from-v1.sh" > "$T/run.log" 2>&1
STATUS=$?
set -e
echo "--- migration output (last lines)"; tail -8 "$T/run.log"; echo "---"

check "V1 archive created" "ls $BACKUP_DIR/kitchen-dashboard-v1-*[0-9].tar.gz >/dev/null"
check "V1 system files archived" "ls $BACKUP_DIR/kitchen-dashboard-v1-*-system.tar.gz >/dev/null"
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
  bash "$ROOT/scripts/migrate-from-v1.sh" > "$T/run2.log" 2>&1 && R2=0 || R2=$?
  check "second run is safe (idempotent)" "[ $R2 -eq 0 ] && grep -q 'Blanquette V1' <(curl -fsS http://127.0.0.1:$PORT/api/favourites)"
else
  check "migration reports failure" "[ $STATUS -ne 0 ] && grep -q 'V1 is back' $T/run.log"
  check "V1 code restored" "[ -f $APP_DIR/src/frontend/js/app.js ] && [ ! -f $APP_DIR/src/backend/app.py ]"
  check "V1 services restored" "grep -q 'V1 kiosk' $ETC/systemd/system/kitchen-kiosk.service"
  check "V1 sudoers restored" "! grep -q kitchen-kiosk $ETC/sudoers.d/kiosk-deploy"
  check "V1 hook restored" "grep -q 'V1 hook' $GIT_DIR/hooks/post-receive"
  check "V1 restarted" "tail -1 $T/systemctl.log | grep -q 'start kitchen-backend kitchen-kiosk'"
fi
[ "$FAILED" = 0 ] && echo "ALL PASSED ($MODE)" || { echo "SOME FAILED ($MODE) — logs in $T"; exit 1; }
