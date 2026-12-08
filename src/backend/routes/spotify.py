"""Spotify OAuth (Authorization Code, server side). Same routes, scopes and
token file as V1: an existing login on the Pi keeps working."""
from __future__ import annotations

import base64
import json
import time
import urllib.parse

import requests
from flask import Blueprint, jsonify, redirect, request

import config

bp = Blueprint("spotify", __name__, url_prefix="/api/spotify")

SCOPES = " ".join([
    "streaming", "user-read-email", "user-read-private", "user-read-playback-state",
    "user-modify-playback-state", "user-read-currently-playing",
    "playlist-read-private", "playlist-read-collaborative",
    # V2: « Mes albums », « Mes titres », « Mes artistes » in the Music tab.
    # A V1 login lacks them: /status lists them in missing_scopes and the
    # Music tab offers to log in again.
    "user-library-read", "user-follow-read",
    # « ♥ » on the playing track (PUT/DELETE /me/library).
    "user-library-modify",
    # « Pour toi »: top tracks and recently played (Spotify's own mixes are
    # not given to apps). A login without them is asked to log in again.
    "user-top-read", "user-read-recently-played",
])
TOKEN_URL = "https://accounts.spotify.com/api/token"


def _load() -> dict | None:
    try:
        return json.loads(config.SPOTIFY_TOKENS.read_text())
    except (OSError, json.JSONDecodeError):
        return None


def _save(tokens: dict) -> None:
    config.SPOTIFY_TOKENS.parent.mkdir(parents=True, exist_ok=True)
    config.SPOTIFY_TOKENS.write_text(json.dumps(tokens, indent=2))


def _auth_header() -> str:
    s = config.spotify_settings()
    return "Basic " + base64.b64encode(f"{s['client_id']}:{s['client_secret']}".encode()).decode()


@bp.get("/status")
def status():
    s = config.spotify_settings()
    tokens = _load()
    body = {"configured": bool(s["client_id"] and s["client_secret"]), "logged_in": tokens is not None}
    if tokens and tokens.get("scope") is not None:
        granted = set(tokens["scope"].split())
        body["missing_scopes"] = [x for x in SCOPES.split() if x not in granted]
    return jsonify(body)


@bp.get("/login")
def login():
    s = config.spotify_settings()
    if not s["client_id"]:
        return "SPOTIFY_CLIENT_ID manquant dans .env", 500
    params = {"client_id": s["client_id"], "response_type": "code",
              "redirect_uri": s["redirect_uri"], "scope": SCOPES}
    return redirect("https://accounts.spotify.com/authorize?" + urllib.parse.urlencode(params))


@bp.get("/callback")
def callback():
    code = request.args.get("code")
    if not code:
        return f"Erreur Spotify : {request.args.get('error', 'pas de code')}", 400
    resp = requests.post(TOKEN_URL, timeout=10, headers={"Authorization": _auth_header()}, data={
        "grant_type": "authorization_code", "code": code,
        "redirect_uri": config.spotify_settings()["redirect_uri"],
    })
    if resp.status_code != 200:
        return f"Échange du code refusé par Spotify : {resp.text[:200]}", 502
    tokens = resp.json()
    tokens["expires_at"] = int(time.time()) + int(tokens.get("expires_in", 3600))
    _save(tokens)
    return redirect("/#musique")


@bp.get("/token")
def token():
    tokens = _load()
    if not tokens:
        return jsonify(error="not_logged_in"), 401
    if tokens.get("expires_at", 0) - time.time() < 60:
        resp = requests.post(TOKEN_URL, timeout=10, headers={"Authorization": _auth_header()}, data={
            "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"],
        })
        if resp.status_code != 200:
            return jsonify(error="refresh_failed"), 401
        fresh = resp.json()
        tokens["access_token"] = fresh["access_token"]
        tokens["expires_at"] = int(time.time()) + int(fresh.get("expires_in", 3600))
        if fresh.get("scope") is not None:
            tokens["scope"] = fresh["scope"]
        if fresh.get("refresh_token"):
            tokens["refresh_token"] = fresh["refresh_token"]
        _save(tokens)
    return jsonify(access_token=tokens["access_token"], expires_at=tokens["expires_at"])
