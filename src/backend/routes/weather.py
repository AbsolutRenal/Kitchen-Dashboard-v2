"""Weather for the home block, from Open-Meteo (free, no key, no account).

The city comes from KD_WEATHER_CITY (default Paris), or exact coordinates from
KD_WEATHER_LAT / KD_WEATHER_LON. Answers are cached 15 minutes. With KD_DEMO=1
or KD_WEATHER_FAKE=1 a fixed forecast is served (tests, screenshots, offline).
"""
from __future__ import annotations

import os
import time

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
}


def _place() -> tuple[float, float, str]:
    city = os.environ.get("KD_WEATHER_CITY", "Paris").strip() or "Paris"
    lat, lon = os.environ.get("KD_WEATHER_LAT"), os.environ.get("KD_WEATHER_LON")
    if lat and lon:
        return float(lat), float(lon), city
    key = "geo:" + city
    if key not in _cache:
        r = requests.get(GEOCODE_URL, params={"name": city, "count": 1, "language": "fr", "format": "json"}, timeout=8)
        r.raise_for_status()
        hit = (r.json().get("results") or [None])[0]
        if not hit:
            raise LookupError(f"unknown city: {city}")
        _cache[key] = (hit["latitude"], hit["longitude"], hit.get("name", city))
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
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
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
    }
    _cache["forecast"] = (time.time(), data)
    return data


@bp.get("", strict_slashes=False)
def weather():
    try:
        return jsonify(forecast())
    except (requests.RequestException, LookupError, KeyError, ValueError) as e:
        return jsonify(error="weather_unavailable", detail=str(e)[:200]), 503
