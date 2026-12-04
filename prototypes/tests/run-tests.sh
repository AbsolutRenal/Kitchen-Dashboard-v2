#!/usr/bin/env bash
# Runs the automated prototype checks in real Chromium (800x480, touch).
# Starts the prototype server (port 5000) and a fake third-party site (8765).
#   cd prototypes/tests && npm install && npx playwright install chromium   # first time
#   bash prototypes/tests/run-tests.sh
# Set CHROME=/path/to/chrome to use another Chromium build.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="${PYTHON:-python3}"
[ -x "$HERE/../.venv/bin/python" ] && PY="$HERE/../.venv/bin/python"

# A clean, throwaway token path so tests never touch real Spotify tokens.
export SPOTIFY_TOKENS_FILE="$(mktemp -d)/none/spotify_tokens.json"
unset SPOTIFY_CLIENT_ID SPOTIFY_CLIENT_SECRET

"$PY" "$HERE/../server/proto_server.py" >/tmp/kd-proto-server.log 2>&1 &
SRV=$!
"$PY" -m http.server 8765 --bind 127.0.0.1 --directory "$HERE/fake-site" >/tmp/kd-fake-site.log 2>&1 &
SITE=$!
trap 'kill $SRV $SITE 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -fsS http://127.0.0.1:5000/api/health >/dev/null 2>&1 && break; sleep 0.25; done

cd "$HERE"
node webview.test.mjs
node spotify.test.mjs
