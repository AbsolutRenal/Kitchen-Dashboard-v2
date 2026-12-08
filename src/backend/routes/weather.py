"""Weather for the home block, from Open-Meteo (free, no key, no account).

The city comes from KD_WEATHER_CITY (default Paris), or exact coordinates from
KD_WEATHER_LAT / KD_WEATHER_LON. Answers are cached 15 minutes. With KD_DEMO=1
or KD_WEATHER_FAKE=1 a fixed forecast is served (tests, screenshots, offline).
"""
from __future__ import annotations

import os
import re
import time
import unicodedata

import requests
from flask import Blueprint, jsonify

bp = Blueprint("weather", __name__, url_prefix="/api/weather")

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
CACHE_S = 15 * 60
_cache: dict = {}

FAKE = {
    "city": "Paris",
    "now": {"temp": 7.4, "code": 2, "is_day": 0},
    "today": {"max": 9.1, "min": 3.2, "rain": 20, "code": 3},
    "hours": [{"time": f"{h:02d}:00", "temp": t, "code": c}
              for h, t, c in [(19, 7, 2), (20, 6, 3), (21, 6, 3), (22, 5, 61)]],
    "sun": {"rise": "08:30", "set": "17:00"},
}


def _fold(text: str) -> str:
    """Lowercase, no accents, no dashes: « Pas-de-Calais » ~ « pas de calais »."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _split_city(city: str) -> tuple[str, str]:
    """« Montreuil, Pas-de-Calais », « Montreuil en Pas-de-Calais » or « Montreuil (62) »
    → ("Montreuil", "Pas-de-Calais" / "62"). Several towns share a name; the hint picks one."""
    m = re.match(r"^(.+?)\s*(?:,|\(|\s+en\s+|\s+dans\s+l[ae']\s*)\s*(.+?)\)?$", city)
    return (m.group(1).strip(), m.group(2).strip()) if m else (city, "")


def _matches(hit: dict, hint: str) -> bool:
    h = _fold(hint)
    if h.isdigit():  # department number: postcodes start with it
        return any(str(pc).startswith(h) for pc in hit.get("postcodes") or [])
    return any(h and h in _fold(str(hit.get(k) or "")) for k in ("admin1", "admin2", "admin3", "country"))


def _place() -> tuple[float, float, str]:
    city = os.environ.get("KD_WEATHER_CITY", "Paris").strip() or "Paris"
    lat, lon = os.environ.get("KD_WEATHER_LAT"), os.environ.get("KD_WEATHER_LON")
    if lat and lon:
        return float(lat), float(lon), city
    key = "geo:" + city
    if key not in _cache:
        name, hint = _split_city(city)
        r = requests.get(GEOCODE_URL, params={"name": name, "count": 10, "language": "fr", "format": "json"}, timeout=8)
        r.raise_for_status()
        hits = r.json().get("results") or []
        if hint:
            hits = [h for h in hits if _matches(h, hint)]
        else:  # same name in several countries: prefer France
            hits.sort(key=lambda h: h.get("country_code") != "FR")
        if not hits:
            raise LookupError(f"unknown city: {city}")
        hit = hits[0]
        _cache[key] = (hit["latitude"], hit["longitude"], hit.get("name", name))
    return _cache[key]


def forecast() -> dict:
    if os.environ.get("KD_DEMO") == "1" or os.environ.get("KD_WEATHER_FAKE") == "1":
        return FAKE
    hit = _cache.get("forecast")
    if hit and time.time() - hit[0] < CACHE_S:
        return hit[1]
    lat, lon, city = _place()
    r = requests.get(FORECAST_URL, params={
        "latitude": lat, "longitude": lon, "timezone": "auto",
        "current": "temperature_2m,weather_code,is_day",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset",
        "hourly": "temperature_2m,weather_code", "forecast_hours": 6, "forecast_days": 1,
    }, timeout=8)
    r.raise_for_status()
    j = r.json()
    cur, day, hours = j["current"], j["daily"], j.get("hourly", {})
    data = {
        "city": city,
        "now": {"temp": cur["temperature_2m"], "code": cur["weather_code"], "is_day": cur.get("is_day", 1)},
        "today": {"max": day["temperature_2m_max"][0], "min": day["temperature_2m_min"][0],
                  "rain": (day.get("precipitation_probability_max") or [None])[0], "code": day["weather_code"][0]},
        "hours": [{"time": t[-5:], "temp": temp, "code": code}
                  for t, temp, code in zip(hours.get("time", []), hours.get("temperature_2m", []), hours.get("weather_code", []))],
        # local times of day (timezone=auto), for the automatic dark theme
        "sun": {"rise": (day.get("sunrise") or [""])[0][-5:] or None, "set": (day.get("sunset") or [""])[0][-5:] or None},
    }
    _cache["forecast"] = (time.time(), data)
    return data


@bp.get("", strict_slashes=False)
def weather():
    try:
        return jsonify(forecast())
    except (requests.RequestException, LookupError, KeyError, ValueError) as e:
        return jsonify(error="weather_unavailable", detail=str(e)[:200]), 503
