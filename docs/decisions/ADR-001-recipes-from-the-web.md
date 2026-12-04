# ADR-001: How recipes from the web are shown

Status: **accepted in principle** (user, 4 Dec 2026), prototype ready,
waiting for the test on the Pi against the real sites.

## Problem

In V1 the "webview" was an `<iframe>`. Google, Marmiton and 750g refuse to be
framed (`X-Frame-Options`), so the core recipe feature never worked.

The user's requirement: the recipe is shown **inside the dashboard**, never by
leaving it; ideally not the web page at all but **only the recipe, as clean
formatted text**.

## Options considered

| Option | Verdict |
|---|---|
| A. Chromium extension drawing a Back / Save bar over the real site (first prototype) | Rejected by the user: it is still the site, full page, and the dashboard page is unloaded while it is open (which also stopped the music, see ADR-002). |
| B. Electron with a `<webview>` | Still the full site with its ads; heavier on a Pi 4; Widevine for Spotify not guaranteed on Linux ARM64. |
| C. Proxy stripping frame headers | Fragile (logins, consent banners, scripts), and still the full site. |
| **D. The Pi downloads the page and extracts the recipe; the dashboard renders it** | **Chosen.** |

## Decision

1. **Search** runs on the Pi against the search pages of Marmiton and 750g
   (`prototypes/server/recipes.py`, `SOURCES`). Recipe links are recognised by
   URL shape (`/recettes/recette_…_123.aspx`, `…-r123.htm`) and shown as native
   cards. Google is dropped: its pages cannot be embedded and its Custom Search
   JSON API stops on 1 January 2027.
2. **Extraction** uses the schema.org `Recipe` data that recipe sites publish,
   through the `recipe-scrapers` library (MIT, version pinned). It has
   dedicated support for Marmiton, 750g, CuisineAZ, Journal des Femmes,
   Petitchef and more, and a generic schema.org mode for other sites. Output:
   title, photo, times, servings, ingredient groups, steps grouped in sections.
3. **Fallback**: a page with no recipe data is shown in a simple reader mode
   (main text only, no navigation, no scripts).
4. **★ Sauvegarder** stores the extracted recipe in SQLite (`recipe_json`
   column added to the V1 `favourites` table with `ALTER TABLE`, so existing
   favourites are kept). A saved recipe opens from the database, offline.
   Old V1 favourites (URL only) are extracted on first open.

## Consequences

- The user never leaves the dashboard; no ads, no cookie banners, large text
  readable from a distance, ingredients and steps side by side.
- The dashboard page is never unloaded, so music playing from the page keeps
  playing (ADR-002 problem gone).
- Depends on sites keeping their schema.org data and their search page
  layout. Both are maintained by the sites for Google's own recipe results, so
  they are stable in practice; `check-sites.py` detects a break quickly.
- Search sources are a list: adding CuisineAZ or Journal des Femmes is one entry.
- Personal, low-volume use (one kitchen), with a normal browser identity. If a
  site starts blocking the Pi, that source shows « indisponible » and the
  others keep working.
