#!/usr/bin/env bash
# Regenerates the README screenshots (docs/screenshots/*.png) from the real app
# in demo mode, with the same fake recipe site as the tests. Run after any
# visible change, then check the images and commit them with the change.
#   bash scripts/screenshots.sh
# Needs what the tests need (see tests/run-tests.sh). CHROME=/path picks Chromium.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${PYTHON:-python3}"
[ -x "$ROOT/.venv/bin/python" ] && PY="$ROOT/.venv/bin/python"
PORT=5056 SITE_PORT=8767

bash "$ROOT/tests/fixtures/fetch-fixtures.sh" >/dev/null
SITE_DIR="$(mktemp -d)"
cp -R "$ROOT/tests/fixtures/fake-site/." "$SITE_DIR/"
for f in marmiton 750g cuisineaz journaldesfemmes; do cp "$ROOT/tests/fixtures/.downloaded/$f.html" "$SITE_DIR/r/$f.html"; done

export KD_SEARCH_SOURCES="[
  {\"name\": \"Marmiton\", \"url\": \"http://127.0.0.1:$SITE_PORT/search.html?q={q}\", \"pattern\": \"127\\\\.0\\\\.0\\\\.1:$SITE_PORT/r/[^/]+\\\\.html$\"}
]"
export KD_DATA_DIR="$(mktemp -d)" PORT KD_DEMO=1
unset SPOTIFY_CLIENT_ID SPOTIFY_CLIENT_SECRET
"$PY" "$ROOT/src/backend/app.py" >/tmp/kd-shots-app.log 2>&1 &
APP_PID=$!
"$PY" -m http.server "$SITE_PORT" --bind 127.0.0.1 --directory "$SITE_DIR" >/dev/null 2>&1 &
SITE_PID=$!
trap 'kill $APP_PID $SITE_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break; sleep 0.25; done

cd "$ROOT/tests"
APP_URL="http://127.0.0.1:$PORT/" OUT="$ROOT/docs/screenshots" node e2e/screenshots.mjs
# the same screens in the dark theme
mkdir -p "$ROOT/docs/screenshots/dark"
APP_URL="http://127.0.0.1:$PORT/" OUT="$ROOT/docs/screenshots/dark" THEME=dark node e2e/screenshots.mjs
