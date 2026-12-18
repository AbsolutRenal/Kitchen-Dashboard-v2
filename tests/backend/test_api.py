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
    for var in ("SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "KD_DEMO", "ANTHROPIC_API_KEY", "KD_IDEAS_FAKE", "KD_WEATHER_FAKE",
                "KD_HUB", "KD_HUB_PORT", "KD_HUB_HOST", "KD_REMOTE_TOKEN"):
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
    assert client.get("/api/config").json == {"spotify": False, "demo": False, "ideas": False, "hub": 8765}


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
    assert {"user-library-read", "user-follow-read", "user-top-read", "user-read-recently-played"} <= set(st["missing_scopes"])


def test_frontend_is_served_without_cache(client):
    r = client.get("/")
    assert r.status_code == 200 and b"Kitchen Dashboard" in r.data
    assert r.headers["Cache-Control"] == "no-cache"
    assert client.get("/js/main.js").status_code == 200
    assert client.get("/api/unknown").status_code == 404


def test_recipe_routes_validate_input(client):
    assert client.get("/api/recipes/search").status_code == 400
    assert client.get("/api/recipes/extract?url=file:///etc/passwd").status_code == 400


# ---------------------------------------------------------------- phase 2

def test_shopping_add_dedupe_tick_clear_and_qr(client):
    r = client.post("/api/shopping", json={"items": ["500 g de tomates", "1 oignon"], "recipe": "Ratatouille"})
    assert r.status_code == 201 and r.json["added"] == 2
    r = client.post("/api/shopping", json={"items": ["1 oignon", "pain"], "recipe": "Ratatouille"})
    assert r.json["added"] == 1                                   # « 1 oignon » already to buy
    items = client.get("/api/shopping").json
    assert [i["text"] for i in items] == ["500 g de tomates", "1 oignon", "pain"]
    first = items[0]["id"]
    items = client.patch(f"/api/shopping/{first}", json={"done": True}).json
    assert items[-1]["id"] == first and items[-1]["done"] is True  # ticked go last
    text = client.get("/api/shopping/text").get_data(as_text=True)
    assert "Ratatouille\n- 1 oignon\n- pain" in text and "tomates" not in text
    qr = client.get("/api/shopping/qr.svg")
    assert qr.status_code == 200 and qr.mimetype == "image/svg+xml" and b"<svg" in qr.data
    assert [i["text"] for i in client.delete("/api/shopping?done=1").json] == ["1 oignon", "pain"]
    assert client.delete("/api/shopping").json == []
    assert client.post("/api/shopping", json={"items": []}).status_code == 400


def test_weather_fake_and_unavailable(client, monkeypatch):
    monkeypatch.setenv("KD_WEATHER_FAKE", "1")
    w = client.get("/api/weather").json
    assert {"city", "now", "today", "hours"} <= w.keys() and isinstance(w["now"]["code"], int)
    monkeypatch.delenv("KD_WEATHER_FAKE")
    import requests
    from routes import weather
    weather._cache.clear()
    def boom(*a, **k):
        raise requests.ConnectionError("offline")
    monkeypatch.setattr(weather.requests, "get", boom)
    r = client.get("/api/weather")
    assert r.status_code == 503 and r.json["error"] == "weather_unavailable"


def test_weather_maps_open_meteo_answer(client, monkeypatch):
    from routes import weather
    weather._cache.clear()
    monkeypatch.setenv("KD_WEATHER_LAT", "48.85")
    monkeypatch.setenv("KD_WEATHER_LON", "2.35")
    monkeypatch.setenv("KD_WEATHER_CITY", "Paris")
    seen = {}

    class Resp:
        def raise_for_status(self): pass
        def json(self):
            return {"current": {"temperature_2m": 6.2, "weather_code": 61, "is_day": 1},
                    "daily": {"temperature_2m_max": [8.0], "temperature_2m_min": [2.5],
                              "precipitation_probability_max": [80], "weather_code": [61],
                              "sunrise": ["2026-12-05T08:38"], "sunset": ["2026-12-05T16:56"]},
                    "hourly": {"time": ["2026-12-05T12:00", "2026-12-05T13:00"],
                               "temperature_2m": [6.0, 7.0], "weather_code": [61, 3]}}

    def fake_get(url, params, timeout):
        seen.update(params)
        return Resp()
    monkeypatch.setattr(weather.requests, "get", fake_get)
    w = client.get("/api/weather").json
    assert seen["latitude"] == 48.85 and seen["timezone"] == "auto"
    assert w["now"] == {"temp": 6.2, "code": 61, "is_day": 1}
    assert w["today"]["rain"] == 80 and w["hours"][1] == {"time": "13:00", "temp": 7.0, "code": 3}
    assert w["sun"] == {"rise": "08:38", "set": "16:56"}   # local times, for the automatic dark theme


@pytest.mark.parametrize("city, lat", [
    ("Montreuil en Pas-de-Calais", 50.46), ("Montreuil, Pas-de-Calais", 50.46), ("Montreuil (62)", 50.46),
    ("Montreuil, Seine-Saint-Denis", 48.86), ("montreuil en seine saint denis", 48.86), ("Montreuil", 48.86),
])
def test_weather_city_with_department_picks_the_right_town(client, monkeypatch, city, lat):
    from routes import weather
    weather._cache.clear()
    monkeypatch.delenv("KD_WEATHER_LAT", raising=False)
    monkeypatch.delenv("KD_WEATHER_LON", raising=False)
    monkeypatch.setenv("KD_WEATHER_CITY", city)
    towns = [  # what Open-Meteo answers for « Montreuil », biggest first
        {"name": "Montreuil", "latitude": 48.86, "longitude": 2.44, "country_code": "FR", "country": "France",
         "admin1": "Île-de-France", "admin2": "Seine-Saint-Denis", "postcodes": ["93100"]},
        {"name": "Montreuil", "latitude": 50.46, "longitude": 1.76, "country_code": "FR", "country": "France",
         "admin1": "Hauts-de-France", "admin2": "Pas-de-Calais", "postcodes": ["62170"]},
    ]
    asked = []

    class Resp:
        def __init__(self, j): self.j = j
        def raise_for_status(self): pass
        def json(self): return self.j

    def fake_get(url, params, timeout):
        if "geocoding" in url:
            asked.append(params["name"])
            return Resp({"results": towns})
        return Resp({"current": {"temperature_2m": 5, "weather_code": 0, "is_day": 1},
                     "daily": {"temperature_2m_max": [8], "temperature_2m_min": [1], "weather_code": [0]}})
    monkeypatch.setattr(weather.requests, "get", fake_get)
    assert weather._place()[0] == lat
    assert asked == ["Montreuil"] or asked == ["montreuil"]
    assert client.get("/api/weather").json["city"] == "Montreuil"


def test_weather_unknown_city_says_which(client, monkeypatch):
    from routes import weather
    weather._cache.clear()
    monkeypatch.delenv("KD_WEATHER_LAT", raising=False)
    monkeypatch.delenv("KD_WEATHER_LON", raising=False)
    monkeypatch.setenv("KD_WEATHER_CITY", "Montreuil, Bretagne")

    class Resp:
        def raise_for_status(self): pass
        def json(self): return {"results": [{"name": "Montreuil", "latitude": 1, "longitude": 1, "admin2": "Seine-Saint-Denis"}]}
    monkeypatch.setattr(weather.requests, "get", lambda url, params, timeout: Resp())
    r = client.get("/api/weather")
    assert r.status_code == 503 and "Montreuil, Bretagne" in r.json["detail"]


def test_ideas_without_key_says_so(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("KD_IDEAS_FAKE", raising=False)
    assert client.get("/api/config").json["ideas"] is False
    r = client.post("/api/ideas", json={"fridge": "courgettes"})
    assert r.status_code == 503 and r.json["error"] == "no_key"


def test_ideas_call_claude_with_season_fridge_and_saved_recipes(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.delenv("KD_IDEAS_FAKE", raising=False)
    client.post("/api/favourites", json={"title": "Tarte aux poireaux", "url": "https://www.750g.com/t.htm"})
    from routes import ideas
    calls = {}

    class Block:
        type = "text"
        text = json.dumps({"ideas": [{"title": f"Idée {i}", "pitch": "p", "minutes": 20, "query": "q", "uses": []} for i in range(5)]})

    class Messages:
        def create(self, **kw):
            calls.update(kw)
            return type("R", (), {"stop_reason": "end_turn", "content": [Block()]})()

    class FakeClient:
        def __init__(self, *a, **k):
            self.beta = type("B", (), {"messages": Messages()})()
    monkeypatch.setattr(ideas.anthropic, "Anthropic", FakeClient)
    r = client.post("/api/ideas", json={"fridge": "2 courgettes, feta", "wishes": ["Rapide"]})
    assert r.status_code == 200 and len(r.json["ideas"]) == 4      # capped at 4
    prompt = calls["messages"][0]["content"]
    assert "2 courgettes, feta" in prompt and "Rapide" in prompt and "Tarte aux poireaux" in prompt
    assert calls["model"] == "claude-opus-5-5" and calls["fallbacks"] == "default"
    assert calls["output_config"]["format"]["type"] == "json_schema"


def test_ideas_usage_counts_what_the_dashboard_spends(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.delenv("KD_AI_CREDIT", raising=False)
    from routes import ideas
    u = client.get("/api/ideas/usage").json
    assert u["month_requests"] == 0 and u["month_usd"] == 0 and u["left_usd"] is None

    class Block:
        type = "text"
        text = json.dumps({"ideas": []})

    class Usage:
        input_tokens, output_tokens = 1000, 2000

    class Messages:
        def create(self, **kw):
            return type("R", (), {"stop_reason": "end_turn", "content": [Block()], "usage": Usage(), "model": "claude-opus-5-5"})()

    class FakeClient:
        def __init__(self, *a, **k):
            self.beta = type("B", (), {"messages": Messages()})()
    monkeypatch.setattr(ideas.anthropic, "Anthropic", FakeClient)
    client.post("/api/ideas", json={})
    client.post("/api/ideas", json={})
    u = client.get("/api/ideas/usage").json
    # 1000 × $4/M + 2000 × $20/M = $0.044 per request
    assert u["month_requests"] == 2 and abs(u["month_usd"] - 0.088) < 1e-9
    monkeypatch.setenv("KD_AI_CREDIT", "5,00")
    u = client.get("/api/ideas/usage").json
    assert u["credit_usd"] == 5.0 and u["left_usd"] == 4.91


def test_ideas_refusal_is_an_error_not_a_crash(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    from routes import ideas

    class Messages:
        def create(self, **kw):
            return type("R", (), {"stop_reason": "refusal", "content": []})()

    class FakeClient:
        def __init__(self, *a, **k):
            self.beta = type("B", (), {"messages": Messages()})()
    monkeypatch.setattr(ideas.anthropic, "Anthropic", FakeClient)
    r = client.post("/api/ideas", json={})
    assert r.status_code == 502 and r.json["error"] == "no_ideas"


def test_ideas_link_gives_the_request_as_text_for_the_phone(client):
    for i in range(20):   # many saved recipes: only the latest 4 go in, the QR stays scannable
        client.post("/api/favourites", json={"title": f"Recette numéro {i} avec un titre bien trop long pour tenir", "url": f"https://www.750g.com/r{i}.htm"})
    r = client.post("/api/ideas/link", json={"fridge": "2 courgettes, feta", "wishes": ["Rapide", "De saison"]})
    assert r.status_code == 200
    prompt = r.json["prompt"]
    assert "url" not in r.json   # the Claude app drops a prefilled link: plain text to copy instead
    assert "2 courgettes, feta" in prompt and "rapide, de saison" in prompt and "Recette numéro 19" in prompt
    assert "Recette numéro 15 " not in prompt
    # scannable from the 800×480 screen: a short text means a coarse QR code
    assert len(prompt.encode()) < 600, len(prompt.encode())
    assert r.json["qr_svg"].startswith("<svg")
