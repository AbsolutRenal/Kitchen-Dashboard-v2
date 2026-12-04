"""Risk-prototype server for Kitchen Dashboard V2.

Serves two throwaway pages that answer the two technical risks listed in
section 13 of the V1 documentation:

  /            -> recipe prototype (search + recipe shown as clean text)
  /spotify     -> Spotify audio prototype (Widevine + Web Playback SDK)

It deliberately reuses the V1 configuration so nothing has to be set up again:
  * same port (5000) and same callback route (/api/spotify/callback)
  * same .env variable names (SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET,
    SPOTIFY_REDIRECT_URI)
  * same token file format (data/spotify_tokens.json)

Favourites saved from the recipe prototype go to a separate SQLite file
(prototypes/.proto-data/proto.db) so the real favourites are never touched.
"""

from __future__ import annotations

import base64
import json
import os
import sqlite3
import time
import urllib.parse
from pathlib import Path

import requests
from flask import Flask, jsonify, redirect, request, send_from_directory

import recipes

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
PROTO_DATA = Path(os.environ.get("KD_PROTO_DATA", HERE.parent / ".proto-data"))
PROTO_DATA.mkdir(exist_ok=True)
DB_PATH = PROTO_DATA / "proto.db"

# Spotify token file: defaults to the V1 one on the Pi so no new login is needed.
TOKENS_PATH = Path(
    os.environ.get(
        "SPOTIFY_TOKENS_FILE",
        "/home/pi/devel/kitchen-dashboard/data/spotify_tokens.json",
    )
)
if not TOKENS_PATH.parent.exists():
    TOKENS_PATH = PROTO_DATA / "spotify_tokens.json"

CLIENT_ID = os.environ.get("SPOTIFY_CLIENT_ID", "")
CLIENT_SECRET = os.environ.get("SPOTIFY_CLIENT_SECRET", "")
REDIRECT_URI = os.environ.get(
    "SPOTIFY_REDIRECT_URI", "http://127.0.0.1:5000/api/spotify/callback"
)
SCOPES = " ".join(
    [
        "streaming",
        "user-read-email",
        "user-read-private",
        "user-read-playback-state",
        "user-modify-playback-state",
        "user-read-currently-playing",
        "playlist-read-private",
        "playlist-read-collaborative",
    ]
)

app = Flask(__name__, static_folder=None)


# --------------------------------------------------------------------------- db
def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    # Same schema as V1 so the real table can be reused later.
    conn.execute(
        """CREATE TABLE IF NOT EXISTS favourites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            url TEXT NOT NULL,
            thumbnail TEXT,
            source TEXT,
            tag TEXT,
            emoji TEXT,
            saved_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )"""
    )
    # V2 addition: the extracted recipe itself, so it reads offline. Added with
    # ALTER so the V1 database can be upgraded in place.
    cols = {r[1] for r in conn.execute("PRAGMA table_info(favourites)")}
    if "recipe_json" not in cols:
        conn.execute("ALTER TABLE favourites ADD COLUMN recipe_json TEXT")
    return conn


def _row(r: sqlite3.Row, full: bool = False) -> dict:
    d = dict(r)
    raw = d.pop("recipe_json", None)
    d["has_recipe"] = bool(raw)
    if full and raw:
        d["recipe"] = json.loads(raw)
    return d


@app.get("/api/health")
def health():
    return jsonify(status="ok", mode="prototype")


@app.get("/api/favourites/", strict_slashes=False)
def list_favourites():
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM favourites ORDER BY saved_at DESC, id DESC"
        ).fetchall()
    return jsonify([_row(r) for r in rows])


@app.get("/api/favourites/<int:fav_id>")
def get_favourite(fav_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM favourites WHERE id = ?", (fav_id,)).fetchone()
    if not row:
        return jsonify(error="not_found"), 404
    return jsonify(_row(row, full=True))


@app.post("/api/favourites/", strict_slashes=False)
def add_favourite():
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    url = (data.get("url") or "").strip()
    if not title or not url.startswith(("http://", "https://")):
        return jsonify(error="title and http(s) url required"), 400
    with db() as conn:
        existing = conn.execute(
            "SELECT * FROM favourites WHERE url = ?", (url,)
        ).fetchone()
        if existing:
            return jsonify(_row(existing) | {"duplicate": True}), 200
        recipe = data.get("recipe")
        cur = conn.execute(
            "INSERT INTO favourites (title, url, thumbnail, source, tag, emoji, recipe_json)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                title[:300],
                url,
                data.get("thumbnail"),
                data.get("source"),
                data.get("tag"),
                data.get("emoji"),
                json.dumps(recipe, ensure_ascii=False) if recipe else None,
            ),
        )
        row = conn.execute(
            "SELECT * FROM favourites WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return jsonify(_row(row)), 201


@app.delete("/api/favourites/<int:fav_id>")
def delete_favourite(fav_id: int):
    with db() as conn:
        conn.execute("DELETE FROM favourites WHERE id = ?", (fav_id,))
    return jsonify(deleted=fav_id)


# ---------------------------------------------------------------------- recipes
@app.get("/api/recipes/search")
def recipes_search():
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify(error="q required"), 400
    return jsonify(recipes.search(q))


@app.get("/api/recipes/extract")
def recipes_extract():
    url = (request.args.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        return jsonify(error="http(s) url required"), 400
    try:
        return jsonify(recipes.extract(url))
    except requests.RequestException as exc:
        return jsonify(error="fetch_failed", detail=str(exc)[:300]), 502


# ---------------------------------------------------------------------- spotify
def _save_tokens(tokens: dict) -> None:
    TOKENS_PATH.parent.mkdir(parents=True, exist_ok=True)
    TOKENS_PATH.write_text(json.dumps(tokens, indent=2))


def _load_tokens() -> dict | None:
    if not TOKENS_PATH.exists():
        return None
    try:
        return json.loads(TOKENS_PATH.read_text())
    except (OSError, json.JSONDecodeError):
        return None


def _basic_auth() -> str:
    raw = f"{CLIENT_ID}:{CLIENT_SECRET}".encode()
    return "Basic " + base64.b64encode(raw).decode()


@app.get("/api/spotify/status")
def spotify_status():
    return jsonify(
        configured=bool(CLIENT_ID and CLIENT_SECRET),
        logged_in=_load_tokens() is not None,
        tokens_file=str(TOKENS_PATH),
        redirect_uri=REDIRECT_URI,
    )


@app.get("/api/spotify/login")
def spotify_login():
    if not CLIENT_ID:
        return "SPOTIFY_CLIENT_ID missing: load the V1 .env first.", 500
    params = {
        "client_id": CLIENT_ID,
        "response_type": "code",
        "redirect_uri": REDIRECT_URI,
        "scope": SCOPES,
    }
    return redirect(
        "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode(params)
    )


@app.get("/api/spotify/callback")
def spotify_callback():
    code = request.args.get("code")
    if not code:
        return f"Spotify error: {request.args.get('error', 'no code')}", 400
    resp = requests.post(
        "https://accounts.spotify.com/api/token",
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": REDIRECT_URI,
        },
        headers={"Authorization": _basic_auth()},
        timeout=10,
    )
    resp.raise_for_status()
    tokens = resp.json()
    tokens["expires_at"] = int(time.time()) + int(tokens.get("expires_in", 3600))
    _save_tokens(tokens)
    return redirect("/spotify")


@app.get("/api/spotify/token")
def spotify_token():
    tokens = _load_tokens()
    if not tokens:
        return jsonify(error="not_logged_in"), 401
    if tokens.get("expires_at", 0) - time.time() < 60:
        resp = requests.post(
            "https://accounts.spotify.com/api/token",
            data={
                "grant_type": "refresh_token",
                "refresh_token": tokens["refresh_token"],
            },
            headers={"Authorization": _basic_auth()},
            timeout=10,
        )
        if resp.status_code != 200:
            return jsonify(error="refresh_failed", detail=resp.text), 401
        fresh = resp.json()
        tokens["access_token"] = fresh["access_token"]
        tokens["expires_at"] = int(time.time()) + int(fresh.get("expires_in", 3600))
        if fresh.get("refresh_token"):
            tokens["refresh_token"] = fresh["refresh_token"]
        _save_tokens(tokens)
    return jsonify(access_token=tokens["access_token"])


# ----------------------------------------------------------------------- static
@app.get("/")
def recipes_page():
    return send_from_directory(STATIC, "recipes.html")


@app.get("/spotify")
def spotify_page():
    return send_from_directory(STATIC, "spotify.html")


@app.get("/static/<path:name>")
def static_files(name: str):
    return send_from_directory(STATIC, name)


if __name__ == "__main__":
    # Bind to 127.0.0.1 only: Spotify accepts http redirect URIs on loopback only.
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=False)
