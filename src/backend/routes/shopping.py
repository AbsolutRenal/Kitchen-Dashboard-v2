"""Shopping list, kept on the Pi (SQLite), plus a QR code that carries the
list as plain text: the phone's camera reads it with no network and no app."""
from __future__ import annotations

import qrcode
import qrcode.image.svg
from flask import Blueprint, Response, jsonify, request

import db

bp = Blueprint("shopping", __name__, url_prefix="/api/shopping")


def _all(conn) -> list[dict]:
    rows = conn.execute("SELECT * FROM shopping ORDER BY done, id").fetchall()
    return [dict(r) | {"done": bool(r["done"])} for r in rows]


@bp.get("", strict_slashes=False)
def list_items():
    with db.connect() as conn:
        return jsonify(_all(conn))


@bp.post("", strict_slashes=False)
def add_items():
    """{"items": ["500 g de tomates", ...], "recipe": "Ratatouille"} → adds the
    ones not already on the list (still to buy). Returns the whole list."""
    data = request.get_json(silent=True) or {}
    items = [str(x).strip()[:200] for x in (data.get("items") or []) if str(x).strip()]
    recipe = (data.get("recipe") or "").strip()[:200] or None
    if not items:
        return jsonify(error="items required"), 400
    added = 0
    with db.connect() as conn:
        for text in items:
            dup = conn.execute("SELECT 1 FROM shopping WHERE text = ? AND recipe IS ? AND done = 0",
                               (text, recipe)).fetchone()
            if not dup:
                conn.execute("INSERT INTO shopping (text, recipe) VALUES (?, ?)", (text, recipe))
                added += 1
        return jsonify(items=_all(conn), added=added), 201


@bp.patch("/<int:item_id>")
def update_item(item_id: int):
    done = bool((request.get_json(silent=True) or {}).get("done"))
    with db.connect() as conn:
        conn.execute("UPDATE shopping SET done = ? WHERE id = ?", (int(done), item_id))
        return jsonify(_all(conn))


@bp.delete("/<int:item_id>")
def delete_item(item_id: int):
    with db.connect() as conn:
        conn.execute("DELETE FROM shopping WHERE id = ?", (item_id,))
        return jsonify(_all(conn))


@bp.delete("", strict_slashes=False)
def clear():
    """?done=1 removes the ticked items only; without it, everything."""
    with db.connect() as conn:
        if request.args.get("done") == "1":
            conn.execute("DELETE FROM shopping WHERE done = 1")
        else:
            conn.execute("DELETE FROM shopping")
        return jsonify(_all(conn))


def as_text(items: list[dict]) -> str:
    """The list as the phone shows it: grouped by recipe, items still to buy."""
    groups: dict[str, list[str]] = {}
    for it in items:
        if not it["done"]:
            groups.setdefault(it["recipe"] or "Divers", []).append(it["text"])
    lines = ["Liste de courses"]
    for name, texts in groups.items():
        lines += ["", name] + [f"- {t}" for t in texts]
    return "\n".join(lines)


@bp.get("/qr.svg")
def qr():
    with db.connect() as conn:
        text = as_text(_all(conn))
    img = qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, border=1,
                      error_correction=qrcode.constants.ERROR_CORRECT_L)
    resp = Response(img.to_string(encoding="unicode"), mimetype="image/svg+xml")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("/text")
def text():
    with db.connect() as conn:
        return Response(as_text(_all(conn)), mimetype="text/plain; charset=utf-8")
