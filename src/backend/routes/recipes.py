"""Recipe search and extraction (ADR-001)."""
from __future__ import annotations

import requests
from flask import Blueprint, jsonify, request

import recipes_core

bp = Blueprint("recipes", __name__, url_prefix="/api/recipes")


@bp.get("/search")
def search():
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify(error="q required"), 400
    return jsonify(recipes_core.search(q))


@bp.get("/extract")
def extract():
    url = (request.args.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        return jsonify(error="http(s) url required"), 400
    try:
        return jsonify(recipes_core.extract(url))
    except requests.RequestException as exc:
        return jsonify(error="fetch_failed", detail=str(exc)[:300]), 502
