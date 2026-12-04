"""Recipe search and extraction, done on the Pi.

* search(query): asks the search pages of French recipe sites (Marmiton, 750g)
  and returns recipe links as cards. No Google: its pages cannot be embedded and
  its search API closes in January 2027.
* extract(url): downloads a recipe page and turns it into clean data (title,
  photo, times, servings, ingredients, steps) using the schema.org "Recipe"
  data that recipe sites publish, through the recipe-scrapers library.
  If a page has no recipe data, falls back to a simple "reader" text view.

Everything returned is plain data; the dashboard renders it itself, so the user
never leaves the dashboard and nothing from the site (ads, scripts) is shown.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

import requests
from bs4 import BeautifulSoup

HEADERS = {
    # A normal browser identity: some sites answer 403 to unknown clients.
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/140.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "fr-FR,fr;q=0.9",
}
TIMEOUT = 10

# Search sources. {q} is replaced by the URL-encoded query; "pattern" says
# which links on the result page are recipes. Can be overridden (tests) with
# KD_SEARCH_SOURCES='[{"name":..,"url":..,"pattern":..}]'.
DEFAULT_SOURCES = [
    {
        "name": "Marmiton",
        "url": "https://www.marmiton.org/recettes/recherche.aspx?aqt={q}",
        "pattern": r"marmiton\.org/recettes/recette_[^/?#]+_\d+\.aspx$",
    },
    {
        "name": "750g",
        "url": "https://www.750g.com/recherche/?q={q}",
        "pattern": r"750g\.com/[^/?#]+-r\d+\.htm$",
    },
]
SOURCES = json.loads(os.environ["KD_SEARCH_SOURCES"]) if os.environ.get("KD_SEARCH_SOURCES") else DEFAULT_SOURCES
MAX_PER_SOURCE = 8


def fetch(url: str) -> str:
    resp = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
    resp.raise_for_status()
    if not resp.encoding or resp.encoding.lower() == "iso-8859-1":
        resp.encoding = resp.apparent_encoding
    return resp.text


# ----------------------------------------------------------------------- search
def _img_src(img) -> str | None:
    if img is None:
        return None
    for attr in ("data-src", "data-lazy-src", "src"):
        val = img.get(attr)
        if val and not val.startswith("data:"):
            return val
    srcset = img.get("data-srcset") or img.get("srcset")
    if srcset:
        return srcset.split(",")[0].strip().split(" ")[0]
    return None


def links_from_page(html: str, base_url: str, pattern: str, source: str) -> list[dict]:
    """Recipe links found on a page, with a title and a picture when available."""
    soup = BeautifulSoup(html, "lxml")
    rx = re.compile(pattern)
    seen: dict[str, dict] = {}
    for a in soup.find_all("a", href=True):
        url = urllib.parse.urljoin(base_url, a["href"]).split("#")[0]
        if not rx.search(url):
            continue
        img = a.find("img")
        image = _img_src(img)
        image = urllib.parse.urljoin(base_url, image) if image else None  # relative -> absolute
        title = (
            a.get("title")
            or (a.find(["h2", "h3", "h4"]) or a).get_text(" ", strip=True)
            or (img.get("alt") if img else "")
        )
        title = re.sub(r"\s+", " ", title).strip()
        card = seen.get(url)
        if card is None:
            seen[url] = {"title": title, "url": url, "image": image, "source": source}
        else:  # the same recipe is often linked twice (picture + title)
            if len(title) > len(card["title"]):
                card["title"] = title
            card["image"] = card["image"] or image
    return [c for c in seen.values() if c["title"]][:MAX_PER_SOURCE]


def _search_one(src: dict, query: str) -> tuple[str, list[dict], str | None]:
    url = src["url"].replace("{q}", urllib.parse.quote_plus(query))
    try:
        return src["name"], links_from_page(fetch(url), url, src["pattern"], src["name"]), None
    except Exception as exc:  # one site down must not break the others
        return src["name"], [], f"{type(exc).__name__}: {exc}"[:200]


def search(query: str) -> dict:
    with ThreadPoolExecutor(max_workers=len(SOURCES)) as pool:
        parts = list(pool.map(lambda s: _search_one(s, query), SOURCES))
    # Interleave sources so the first screen shows both sites.
    lists = [p[1] for p in parts]
    results = [r for group in _zip_longest(lists) for r in group]
    return {"query": query, "results": results, "errors": {n: e for n, _, e in parts if e}}


def _zip_longest(lists):
    for i in range(max((len(x) for x in lists), default=0)):
        yield [x[i] for x in lists if i < len(x)]


# --------------------------------------------------------------------- extract
_STEP_ONLY = re.compile(r"^\s*[ÉEé]tape\s*\d+\s*:?\s*$", re.I)
_STEP_HEAD = re.compile(r"\s*[ÉEé]tape\s*\d+\s*:\s*(?P<title>[^.!?]{2,60})\s*$", re.I)


def _sections(steps: list[str]) -> list[dict]:
    """Group steps under headings. Some sites (750g) mix "Étape 2 : Préparation"
    into the step text; some (CuisineAZ) add bare "Etape 1" lines."""
    sections = [{"title": None, "steps": []}]
    for raw in steps:
        text = re.sub(r"\s+", " ", raw).strip()
        if not text or _STEP_ONLY.match(text):
            continue
        m = _STEP_HEAD.search(text)
        if m:
            before = text[: m.start()].strip()
            if before:
                sections[-1]["steps"].append(before)
            sections.append({"title": m.group("title").strip(), "steps": []})
            continue
        sections[-1]["steps"].append(text)
    return [s for s in sections if s["steps"]]


def _safe(fn, default=None):
    try:
        val = fn()
        return val if val not in ("", [], None) else default
    except Exception:
        return default


def extract_html(html: str, url: str) -> dict:
    from recipe_scrapers import scrape_html  # heavy import, only when needed

    host = urllib.parse.urlparse(url).hostname or ""
    try:
        s = scrape_html(html, org_url=url, supported_only=False)
        ingredients = _safe(s.ingredients, [])
        steps = _safe(s.instructions_list, [])
    except Exception:
        s, ingredients, steps = None, [], []

    if s is not None and ingredients and steps:
        groups = _safe(s.ingredient_groups, [])
        ingredient_groups = [
            {"title": g.purpose, "items": g.ingredients} for g in groups if g.ingredients
        ] or [{"title": None, "items": ingredients}]
        return {
            "mode": "recipe",
            "url": url,
            "title": _safe(s.title, "Recette"),
            "image": _safe(s.image),
            "source": _safe(s.site_name) or host.removeprefix("www."),
            "total_time": _safe(s.total_time),
            "prep_time": _safe(s.prep_time),
            "cook_time": _safe(s.cook_time),
            "yields": _french_yields(_safe(s.yields)),
            "ingredient_groups": ingredient_groups,
            "sections": _sections(steps),
        }
    return reader_view(html, url)


def _french_yields(y: str | None) -> str | None:
    if not y:
        return None
    m = re.match(r"(\d+)\s*(servings?|items?)", y)
    if m:
        n = int(m.group(1))
        return f"{n} personne{'s' if n > 1 else ''}" if m.group(2).startswith("serving") else f"{n} pièce{'s' if n > 1 else ''}"
    return y


def reader_view(html: str, url: str) -> dict:
    """Fallback for pages without recipe data: keep only the main text."""
    soup = BeautifulSoup(html, "lxml")
    for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "aside", "form", "iframe", "svg", "button"]):
        tag.decompose()
    root = soup.find("article") or soup.find("main") or soup.body or soup
    blocks = []
    for el in root.find_all(["h1", "h2", "h3", "p", "li"]):
        text = re.sub(r"\s+", " ", el.get_text(" ", strip=True))
        if len(text) < 3 or (el.name in ("p", "li") and len(text) < 15 and not re.search(r"\d", text)):
            continue
        kind = "heading" if el.name.startswith("h") else el.name
        if not blocks or blocks[-1]["text"] != text:
            blocks.append({"type": kind, "text": text})
    og = soup.find("meta", property="og:image")
    title = (soup.find("meta", property="og:title") or {}).get("content") or (soup.title.string if soup.title else url)
    return {
        "mode": "reader",
        "url": url,
        "title": re.sub(r"\s+", " ", title or "").strip(),
        "image": og.get("content") if og else None,
        "source": (urllib.parse.urlparse(url).hostname or "").removeprefix("www."),
        "blocks": blocks[:200],
    }


_cache: dict[str, tuple[float, dict]] = {}


def extract(url: str) -> dict:
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    data = extract_html(fetch(url), url)
    _cache[url] = (time.time(), data)
    return data
