#!/usr/bin/env bash
# Runs all automated tests of the V2 app.
#   first time:  python3 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest
#                cd tests && npm install && npx playwright install chromium
#   then:        bash tests/run-tests.sh
# Uses .venv if present (else $PYTHON). CHROME=/path/to/chrome to pick a Chromium build.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${PYTHON:-python3}"
[ -x "$ROOT/.venv/bin/python" ] && PY="$ROOT/.venv/bin/python"
PORT=5055

bash "$ROOT/tests/fixtures/fetch-fixtures.sh" >/dev/null

echo "=== backend (pytest)"
"$PY" -m pytest -q "$ROOT/tests/backend"

# Fake recipe site: a search page + real saved recipe pages (Marmiton, 750g, CuisineAZ, Journal des Femmes).
SITE_DIR="$(mktemp -d)"
cp -R "$ROOT/tests/fixtures/fake-site/." "$SITE_DIR/"
for f in marmiton 750g cuisineaz journaldesfemmes; do cp "$ROOT/tests/fixtures/.downloaded/$f.html" "$SITE_DIR/r/$f.html"; done

export KD_SEARCH_SOURCES='[
  {"name": "FakeSite", "url": "http://127.0.0.1:8765/search.html?q={q}", "pattern": "127\\.0\\.0\\.1:8765/r/[^/]+\\.html$"},
  {"name": "SiteEnPanne", "url": "http://127.0.0.1:8765/missing?q={q}", "pattern": "x"}
]'
export KD_DATA_DIR="$(mktemp -d)"          # never the real data/
export PORT
unset SPOTIFY_CLIENT_ID SPOTIFY_CLIENT_SECRET KD_DEMO ANTHROPIC_API_KEY
export KD_WEATHER_FAKE=1 KD_IDEAS_FAKE=1   # fixed weather and ideas: no network, no API key
export KD_HUB_PORT=5056 KD_HUB_HOST=127.0.0.1 KD_REMOTE_TOKEN=test-token   # kitchen-hub (8765 is the fake site here)
export KD_VOICE_FAKE="Il faut du lait et des œufs."   # what the fake transcription « hears » (no whisper in tests)

"$PY" "$ROOT/src/backend/app.py" >/tmp/kd-test-app.log 2>&1 &
APP_PID=$!
"$PY" -m http.server 8765 --bind 127.0.0.1 --directory "$SITE_DIR" >/tmp/kd-test-site.log 2>&1 &
SITE_PID=$!
trap 'kill $APP_PID $SITE_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && curl -fsS "http://127.0.0.1:$KD_HUB_PORT/health" >/dev/null 2>&1 && break; sleep 0.25; done

echo "=== behaviour (Chromium 800x480, touch)"
cd "$ROOT/tests"
APP_URL="http://127.0.0.1:$PORT/" node e2e/behaviour.test.mjs
