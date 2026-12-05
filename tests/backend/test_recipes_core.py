"""Unit tests of the recipe extraction on real saved pages (see fetch-fixtures.sh).

    bash prototypes/tests/fetch-fixtures.sh
    prototypes/.venv/bin/python -m pytest prototypes/tests   (or: python prototypes/tests/test_recipes.py)
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "src" / "backend"))
import recipes_core as recipes  # noqa: E402

FIX = HERE.parent / "fixtures" / ".downloaded"


def load(name):
    return (FIX / f"{name}.html").read_text(encoding="utf-8")


def test_marmiton():
    r = recipes.extract_html(load("marmiton"), "https://www.marmiton.org/recettes/recette_ratatouille_23223.aspx")
    assert r["mode"] == "recipe"
    assert r["title"] == "Ratatouille"
    assert r["source"] == "Marmiton"
    assert r["yields"] == "4 personnes"
    assert r["total_time"] == 80
    assert len(r["ingredient_groups"][0]["items"]) == 11
    assert sum(len(s["steps"]) for s in r["sections"]) == 11
    assert r["image"].startswith("https://")


def test_750g_step_headings_become_sections():
    r = recipes.extract_html(load("750g"), "https://www.750g.com/salade-de-carottes-r1.htm")
    assert r["mode"] == "recipe"
    assert [s["title"] for s in r["sections"]] == ["Cuisson des carottes", "Préparation de la salade"]
    assert all("Étape" not in step for s in r["sections"] for step in s["steps"])


def test_cuisineaz_bare_step_labels_are_dropped():
    r = recipes.extract_html(load("cuisineaz"), "https://www.cuisineaz.com/recettes/filet-de-saumon-au-four-63049.aspx")
    steps = [t for s in r["sections"] for t in s["steps"]]
    assert steps and not any(t.lower().startswith("etape") for t in steps)


def test_journal_des_femmes_opened_by_link():
    # Not searched (robots.txt forbids its search pages): opened from a pasted link.
    r = recipes.extract_html(load("journaldesfemmes"), "https://cuisine.journaldesfemmes.fr/recette/1-x")
    assert r["mode"] == "recipe"
    assert r["title"] and r["image"].startswith("https://")
    assert r["ingredient_groups"][0]["items"] and r["sections"][0]["steps"]


def test_unknown_site_with_schema_org_still_works():
    r = recipes.extract_html(load("marmiton"), "https://un-blog-inconnu.fr/ratatouille")
    assert r["mode"] == "recipe" and r["title"] == "Ratatouille"


def test_page_without_recipe_data_falls_back_to_reader():
    html = (HERE.parent / "fixtures" / "fake-site" / "r" / "blog.html").read_text(encoding="utf-8")
    r = recipes.extract_html(html, "https://blog.example/tarte")
    assert r["mode"] == "reader"
    texts = [b["text"] for b in r["blocks"]]
    assert "Tarte de mamie" in texts and "4 pommes golden" in texts
    assert not any("Contact" in t for t in texts)  # navigation removed


def test_search_links_marmiton_pattern():
    html = load("marmiton")  # recipe pages link to related recipes: same link shapes as search pages
    base = "https://www.marmiton.org/recettes/recherche.aspx?aqt=x"
    links = recipes.links_from_page(html, base, recipes.DEFAULT_SOURCES[0]["pattern"], "Marmiton")
    assert links and all("/recettes/recette_" in l["url"] for l in links)
    assert all(l["title"] for l in links)


def test_search_links_750g_pattern():
    links = recipes.links_from_page(load("750g"), "https://www.750g.com/recherche/?q=x", recipes.DEFAULT_SOURCES[1]["pattern"], "750g")
    assert links and all(l["url"].endswith(".htm") and "-r" in l["url"] for l in links)


if __name__ == "__main__":
    failed = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            try:
                fn(); print("PASS ", name)
            except Exception as e:  # noqa: BLE001
                failed += 1; print("FAIL ", name, repr(e))
    sys.exit(1 if failed else 0)
