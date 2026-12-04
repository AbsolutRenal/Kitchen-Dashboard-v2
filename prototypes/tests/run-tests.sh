#!/usr/bin/env bash
# Runs all prototype checks.
#   first time:  cd prototypes/tests && npm install && npx playwright install chromium
#   then:        bash prototypes/tests/run-tests.sh
# Python: uses prototypes/.venv if present (created by run-prototypes.sh), else $PYTHON.
# Set CHROME=/path/to/chrome to use another Chromium build.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="${PYTHON:-python3}"
[ -x "$HERE/../.venv/bin/python" ] && PY="$HERE/../.venv/bin/python"

bash "$HERE/fetch-fixtures.sh" >/dev/null

echo "--- unit tests: recipe extraction"
"$PY" "$HERE/test_recipes.py"

# Fake recipe site: the fake search page + the real saved recipe pages.
SITE_DIR="$(mktemp -d)"
cp -R "$HERE/fake-site/." "$SITE_DIR/"
for f in marmiton 750g cuisineaz; do cp "$HERE/.fixtures/$f.html" "$SITE_DIR/r/$f.html"; done
export KD_SEARCH_SOURCES='[
  {"name": "FakeSite", "url": "http://127.0.0.1:8765/search.html?q={q}", "pattern": "127\\.0\\.0\\.1:8765/r/[^/]+\\.html$"},
  {"name": "SiteEnPanne", "url": "http://127.0.0.1:8765/missing?q={q}", "pattern": "x"}
]'
# Throwaway token path so tests never touch real Spotify tokens.
export SPOTIFY_TOKENS_FILE="$(mktemp -d)/none/spotify_tokens.json"
unset SPOTIFY_CLIENT_ID SPOTIFY_CLIENT_SECRET
export KD_PROTO_DATA="$(mktemp -d)"

"$PY" "$HERE/../server/proto_server.py" >/tmp/kd-proto-server.log 2>&1 &
SRV=$!
"$PY" -m http.server 8765 --bind 127.0.0.1 --directory "$SITE_DIR" >/tmp/kd-fake-site.log 2>&1 &
SITE=$!
trap 'kill $SRV $SITE 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -fsS http://127.0.0.1:5000/api/health >/dev/null 2>&1 && break; sleep 0.25; done

cd "$HERE"
echo "--- end-to-end: recipes (Chromium 800x480, touch)"
node recipes.test.mjs
echo "--- smoke test: Spotify page"
node spotify.test.mjs
