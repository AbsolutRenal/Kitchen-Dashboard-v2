#!/usr/bin/env bash
# Downloads real saved recipe pages (Marmiton, 750g, CuisineAZ, Journal des Femmes) used as test
# fixtures. They come from the recipe-scrapers project's own test data, pinned to
# the version we use, and are not committed here (third-party content).
set -euo pipefail
DEST="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.downloaded"
TAG="15.14.0"
BASE="https://raw.githubusercontent.com/hhursev/recipe-scrapers/$TAG/tests/test_data"
mkdir -p "$DEST"
for pair in "marmiton.org/marmiton:marmiton" "750g.com/g750g:750g" "cuisineaz.com/cuisineaz:cuisineaz" \
            "cuisine.journaldesfemmes.fr/journaldesfemmes_1:journaldesfemmes"; do
  src="${pair%%:*}"; name="${pair##*:}"
  [ -s "$DEST/$name.html" ] || curl -fsSL "$BASE/$src.testhtml" -o "$DEST/$name.html"
done
ls -1 "$DEST"
