"""Recipe ideas from Claude (Anthropic API), in French.

POST /api/ideas {"fridge": "2 courgettes, feta…", "wishes": ["Rapide", "De saison"]}
→ {"ideas": [{"title", "pitch", "minutes", "query", "uses"}]}

Claude gets the date (for the season), the fridge contents, the wishes and the
titles of the saved recipes (to suggest in the same spirit without repeating
them). Each idea carries a search query: the dashboard opens it with the normal
recipe search, so ideas end in real recipes with cooking mode and timers.

Without a key, POST /api/ideas/link writes the same request as a French
message and returns a claude.ai link (and its QR code) that opens a new chat
with it prefilled on the phone: the user's own Claude subscription answers.

Needs ANTHROPIC_API_KEY in the Pi's .env for ideas on the dashboard itself. KD_DEMO=1 or KD_IDEAS_FAKE=1 serve
fixed ideas (tests, screenshots) without calling the API.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from urllib.parse import quote

import qrcode
import qrcode.image.svg

import anthropic
from flask import Blueprint, jsonify, request

import db

bp = Blueprint("ideas", __name__, url_prefix="/api/ideas")

MODEL = "claude-opus-5-5"
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août",
          "septembre", "octobre", "novembre", "décembre"]

SYSTEM = """You suggest home-cooking ideas for a kitchen dashboard in a French home.
Answer in French. Give exactly 4 ideas, varied (not four variations of one dish).
Favour what is in season in France at the given date and what the fridge holds;
an idea may need a few common pantry items (oil, salt, pepper, onion, garlic,
flour, eggs, pasta, rice) but should not depend on many things to buy.
For each idea:
- title: the dish, as a French recipe site would name it (short, no emoji);
- pitch: one sentence, at most 20 words, on why it fits now (season, fridge, wishes);
- minutes: realistic total time in minutes;
- query: 2 to 5 French words to find this recipe on Marmiton or 750g;
- uses: the fridge items it uses (empty if the fridge is empty).
The user's saved recipes show their taste: suggest in that spirit, but not those exact dishes."""

SCHEMA = {
    "type": "object",
    "properties": {
        "ideas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "pitch": {"type": "string"},
                    "minutes": {"type": "integer"},
                    "query": {"type": "string"},
                    "uses": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["title", "pitch", "minutes", "query", "uses"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["ideas"],
    "additionalProperties": False,
}

FAKE = {"ideas": [
    {"title": "Gratin de courgettes à la feta", "pitch": "Tes courgettes et la feta, fondantes et dorées, prêtes avant le film.",
     "minutes": 40, "query": "gratin courgettes feta", "uses": ["courgettes", "feta"]},
    {"title": "Velouté de potimarron", "pitch": "Le potimarron est en pleine saison, doux et réconfortant un soir de décembre.",
     "minutes": 35, "query": "velouté potimarron", "uses": []},
    {"title": "Omelette aux champignons et ciboulette", "pitch": "Express avec tes œufs, parfaite quand on rentre tard.",
     "minutes": 15, "query": "omelette champignons", "uses": ["œufs", "champignons"]},
    {"title": "Tarte fine aux poireaux", "pitch": "Poireau de saison et pâte feuilletée, dans l'esprit de tes tartes gardées.",
     "minutes": 45, "query": "tarte fine poireaux", "uses": []},
]}


def available() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY")) or _fake()


def _fake() -> bool:
    return os.environ.get("KD_DEMO") == "1" or os.environ.get("KD_IDEAS_FAKE") == "1"


def build_prompt(fridge: str, wishes: list[str], saved: list[str], today: dt.date) -> str:
    lines = [f"Date: {today.day} {MONTHS[today.month - 1]} {today.year}."]
    lines.append(f"In the fridge: {fridge}" if fridge else "The fridge contents were not given.")
    if wishes:
        lines.append("Wishes: " + ", ".join(wishes) + ".")
    if saved:
        lines.append("Saved recipes: " + "; ".join(saved) + ".")
    return "\n".join(lines)


def ask_claude(prompt: str) -> dict:
    client = anthropic.Anthropic()   # ANTHROPIC_API_KEY from the environment (.env)
    resp = client.beta.messages.create(
        model=MODEL,
        max_tokens=16000,
        # A safety decline is retried server-side on a fallback model.
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        # Quick ideas on a kitchen screen: low effort keeps the wait short.
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        system=SYSTEM,
        messages=[{"role": "user", "content": prompt}],
    )
    if resp.stop_reason == "refusal":
        raise ValueError("refused")
    text = next(b.text for b in resp.content if b.type == "text")
    return json.loads(text)


def chat_prompt(fridge: str, wishes: list[str], saved: list[str], today: dt.date) -> str:
    """The request as a person would type it in Claude: French and short, so the
    QR code that carries it stays coarse enough to scan from the screen."""
    lines = [f"Nous sommes le {today.day} {MONTHS[today.month - 1]}. Propose 4 idées de plats faits maison, variés et de saison."]
    lines.append(f"Frigo : {fridge}." if fridge else "Frigo : rien de précis.")
    if wishes:
        lines.append("Envies : " + ", ".join(w.lower() for w in wishes) + ".")
    if saved:
        lines.append("J'aime : " + ", ".join(saved) + ".")
    lines.append("Pour chacune : nom, pourquoi en une phrase, temps, ce qu'elle utilise du frigo.")
    return "\n".join(lines)


@bp.post("/link")
def link():
    """No API key needed: a claude.ai link (and QR code) with the request prefilled."""
    data = request.get_json(silent=True) or {}
    fridge = str(data.get("fridge") or "").strip()[:160]
    wishes = [str(w).strip()[:40] for w in (data.get("wishes") or []) if str(w).strip()][:6]
    with db.connect() as conn:
        saved = [r["title"][:40] for r in conn.execute("SELECT title FROM favourites ORDER BY saved_at DESC, id DESC LIMIT 4")]
    prompt = chat_prompt(fridge, wishes, saved, dt.date.today())
    url = "https://claude.ai/new?q=" + quote(prompt, safe="")
    img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, border=2,
                      error_correction=qrcode.constants.ERROR_CORRECT_L)
    return jsonify(prompt=prompt, url=url, qr_svg=img.to_string(encoding="unicode"))


@bp.post("", strict_slashes=False)
def ideas():
    data = request.get_json(silent=True) or {}
    fridge = str(data.get("fridge") or "").strip()[:500]
    wishes = [str(w).strip()[:40] for w in (data.get("wishes") or []) if str(w).strip()][:6]
    if _fake():
        return jsonify(FAKE)
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return jsonify(error="no_key"), 503
    with db.connect() as conn:
        saved = [r["title"] for r in conn.execute("SELECT title FROM favourites ORDER BY saved_at DESC, id DESC LIMIT 40")]
    try:
        result = ask_claude(build_prompt(fridge, wishes, saved, dt.date.today()))
    except anthropic.AuthenticationError:
        return jsonify(error="bad_key"), 502
    except anthropic.RateLimitError:
        return jsonify(error="rate_limited"), 503
    except anthropic.APIConnectionError:
        return jsonify(error="offline"), 503
    except anthropic.APIStatusError as e:
        return jsonify(error="api_error", detail=str(e.message)[:200]), 502
    except (ValueError, StopIteration, json.JSONDecodeError):
        return jsonify(error="no_ideas"), 502
    return jsonify(ideas=result.get("ideas", [])[:4])
