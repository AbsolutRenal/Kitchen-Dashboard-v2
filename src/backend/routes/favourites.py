"""Saved recipes. Same routes as V1 (with or without the trailing slash)."""
from __future__ import annotations

import json

from flask import Blueprint, jsonify, request

import db

bp = Blueprint("favourites", __name__, url_prefix="/api/favourites")


@bp.get("/", strict_slashes=False)
def list_favourites():
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM favourites ORDER BY saved_at DESC, id DESC").fetchall()
    return jsonify([db.favourite_to_dict(r) for r in rows])


@bp.get("/<int:fav_id>")
def get_favourite(fav_id: int):
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM favourites WHERE id = ?", (fav_id,)).fetchone()
    if not row:
        return jsonify(error="not_found"), 404
    return jsonify(db.favourite_to_dict(row, full=True))


@bp.post("/", strict_slashes=False)
def add_favourite():
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    url = (data.get("url") or "").strip()
    if not title or not url.startswith(("http://", "https://")):
        return jsonify(error="title and http(s) url required"), 400
    recipe = data.get("recipe")
    with db.connect() as conn:
        existing = conn.execute("SELECT * FROM favourites WHERE url = ?", (url,)).fetchone()
        if existing:
            if recipe and not existing["recipe_json"]:   # V1 favourite: store the recipe now
                conn.execute("UPDATE favourites SET recipe_json = ? WHERE id = ?",
                             (json.dumps(recipe, ensure_ascii=False), existing["id"]))
            return jsonify(db.favourite_to_dict(existing) | {"duplicate": True}), 200
        cur = conn.execute(
            "INSERT INTO favourites (title, url, thumbnail, source, tag, emoji, recipe_json, total_time)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                title[:300], url, data.get("thumbnail"), data.get("source"),
                data.get("tag"), data.get("emoji"),
                json.dumps(recipe, ensure_ascii=False) if recipe else None,
                (recipe or {}).get("total_time"),
            ),
        )
        row = conn.execute("SELECT * FROM favourites WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify(db.favourite_to_dict(row)), 201


@bp.delete("/<int:fav_id>")
def delete_favourite(fav_id: int):
    with db.connect() as conn:
        conn.execute("DELETE FROM favourites WHERE id = ?", (fav_id,))
    return jsonify(deleted=fav_id)
