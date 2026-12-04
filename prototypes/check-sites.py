"""Command-line check, to run on the Pi: can it search and read real recipe sites?

    prototypes/.venv/bin/python prototypes/check-sites.py ["poulet basquaise"]

Prints, for each search source, how many recipes were found, then extracts the
first recipe of each source and prints its title, ingredient and step counts.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "server"))
import recipes  # noqa: E402

query = sys.argv[1] if len(sys.argv) > 1 else "poulet basquaise"
res = recipes.search(query)
print(f"Search « {query} »: {len(res['results'])} results")
for name, err in res["errors"].items():
    print(f"  ✗ {name}: {err}")
firsts = {}
for r in res["results"]:
    firsts.setdefault(r["source"], r)
for src in recipes.SOURCES:
    n = sum(1 for r in res["results"] if r["source"] == src["name"])
    print(f"  {'✓' if n else '✗'} {src['name']}: {n} recipes")
ok = bool(firsts)
for source, r in firsts.items():
    try:
        d = recipes.extract(r["url"])
        if d["mode"] == "recipe":
            n_ing = sum(len(g["items"]) for g in d["ingredient_groups"])
            n_steps = sum(len(s["steps"]) for s in d["sections"])
            print(f"  ✓ {source}: « {d['title']} » {n_ing} ingredients, {n_steps} steps, image={'yes' if d['image'] else 'no'}")
        else:
            ok = False
            print(f"  ✗ {source}: no recipe data, reader mode ({len(d['blocks'])} blocks) for {r['url']}")
    except Exception as exc:  # noqa: BLE001
        ok = False
        print(f"  ✗ {source}: {type(exc).__name__}: {exc} ({r['url']})")
sys.exit(0 if ok and not res["errors"] else 1)
