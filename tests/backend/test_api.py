"""Backend API tests (pytest). Each test gets its own empty data/ folder."""
import importlib
import json
import sqlite3
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2] / "src" / "backend"
sys.path.insert(0, str(BACKEND))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("KD_DATA_DIR", str(tmp_path))
    for var in ("SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "KD_DEMO"):
        monkeypatch.delenv(var, raising=False)
    import config
    importlib.reload(config)
    monkeypatch.setattr(config, "ENV_FILE", tmp_path / "no.env")
    import db
    importlib.reload(db)
    import app as app_module
    importlib.reload(app_module)
    return app_module.create_app().test_client()


def test_health(client):
    assert client.get("/api/health").json["status"] == "ok"


def test_favourites_crud_with_and_without_trailing_slash(client):
    assert client.get("/api/favourites").json == []
    assert client.get("/api/favourites/").status_code == 200       # V1 route, no 308 redirect
    recipe = {"mode": "recipe", "title": "Ratatouille", "total_time": 80}
    r = client.post("/api/favourites", json={"title": "Ratatouille", "url": "https://www.marmiton.org/r.aspx",
                                             "source": "Marmiton", "recipe": recipe})
    assert r.status_code == 201 and r.json["has_recipe"] is True
    fav_id = r.json["id"]
    dup = client.post("/api/favourites/", json={"title": "x", "url": "https://www.marmiton.org/r.aspx"})
    assert dup.status_code == 200 and dup.json["duplicate"] is True
    listed = client.get("/api/favourites").json
    assert len(listed) == 1 and listed[0]["total_time"] == 80 and "recipe" not in listed[0]
    assert client.get(f"/api/favourites/{fav_id}").json["recipe"]["title"] == "Ratatouille"
    assert client.delete(f"/api/favourites/{fav_id}").json == {"deleted": fav_id}
    assert client.get("/api/favourites").json == []


def test_favourite_validation(client):
    assert client.post("/api/favourites", json={"title": "", "url": "https://x"}).status_code == 400
    assert client.post("/api/favourites", json={"title": "x", "url": "javascript:alert(1)"}).status_code == 400


def test_v1_database_is_upgraded_in_place(tmp_path, monkeypatch):
    # A V1 database: original table, one favourite, no V2 columns.
    tmp_path.mkdir(exist_ok=True)
    conn = sqlite3.connect(tmp_path / "dashboard.db")
    conn.executescript("""CREATE TABLE favourites (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        url TEXT NOT NULL, thumbnail TEXT, source TEXT, tag TEXT, emoji TEXT, saved_at DATETIME DEFAULT CURRENT_TIMESTAMP);
        INSERT INTO favourites (title, url, source, tag, emoji) VALUES ('Tarte V1', 'https://www.750g.com/t-r1.htm', '750g', 'Dessert', '🥧');""")
    conn.commit(); conn.close()
    monkeypatch.setenv("KD_DATA_DIR", str(tmp_path))
    import config, db, app as app_module
    importlib.reload(config); importlib.reload(db); importlib.reload(app_module)
    c = app_module.create_app().test_client()
    favs = c.get("/api/favourites").json
    assert favs[0]["title"] == "Tarte V1" and favs[0]["has_recipe"] is False and favs[0]["tag"] == "Dessert"
    # Saving it again from V2 attaches the extracted recipe to the V1 row.
    c.post("/api/favourites", json={"title": "Tarte V1", "url": "https://www.750g.com/t-r1.htm", "recipe": {"title": "Tarte"}})
    assert c.get(f"/api/favourites/{favs[0]['id']}").json["recipe"] == {"title": "Tarte"}


def test_spotify_status_without_keys(client):
    assert client.get("/api/spotify/status").json == {"configured": False, "logged_in": False}
    assert client.get("/api/spotify/token").status_code == 401
    assert client.get("/api/config").json == {"spotify": False, "demo": False}


def test_spotify_token_is_read_from_v1_token_file(client, tmp_path):
    import time
    (tmp_path / "spotify_tokens.json").write_text(json.dumps(
        {"access_token": "abc", "refresh_token": "r", "expires_at": int(time.time()) + 3600}))
    assert client.get("/api/spotify/token").json["access_token"] == "abc"


def test_spotify_status_lists_scopes_a_v1_login_lacks(client, tmp_path):
    import time
    (tmp_path / "spotify_tokens.json").write_text(json.dumps(
        {"access_token": "abc", "refresh_token": "r", "expires_at": int(time.time()) + 3600,
         "scope": "streaming user-read-email playlist-read-private"}))
    st = client.get("/api/spotify/status").json
    assert st["logged_in"] is True
    assert {"user-library-read", "user-follow-read"} <= set(st["missing_scopes"])


def test_frontend_is_served_without_cache(client):
    r = client.get("/")
    assert r.status_code == 200 and b"Kitchen Dashboard" in r.data
    assert r.headers["Cache-Control"] == "no-cache"
    assert client.get("/js/main.js").status_code == 200
    assert client.get("/api/unknown").status_code == 404


def test_recipe_routes_validate_input(client):
    assert client.get("/api/recipes/search").status_code == 400
    assert client.get("/api/recipes/extract?url=file:///etc/passwd").status_code == 400
