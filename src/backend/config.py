"""Paths and settings. Same names and locations as V1, so the Pi's existing
.env and data/ folder are reused as they are."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # repository root
FRONTEND_DIR = ROOT / "src" / "frontend"
DATA_DIR = Path(os.environ.get("KD_DATA_DIR", ROOT / "data"))
DB_PATH = DATA_DIR / "dashboard.db"
SPOTIFY_TOKENS = DATA_DIR / "spotify_tokens.json"
ENV_FILE = ROOT / ".env"


def load_env_file(path: Path = ENV_FILE) -> None:
    """Read .env for local runs. Never overrides variables already set (systemd
    loads the same file with EnvironmentFile), never writes it."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def hub_settings() -> dict:
    """kitchen-hub, the WebSocket service for the Kitchen Remote and the kiosk.
    KD_REMOTE_TOKEN is the secret the remote sends in its hello (unset: remotes refused)."""
    return {
        "enabled": os.environ.get("KD_HUB", "1") != "0",
        "host": os.environ.get("KD_HUB_HOST", "0.0.0.0"),
        "port": int(os.environ.get("KD_HUB_PORT", 8765)),
        "token": os.environ.get("KD_REMOTE_TOKEN", ""),
    }


def spotify_settings() -> dict:
    return {
        "client_id": os.environ.get("SPOTIFY_CLIENT_ID", ""),
        "client_secret": os.environ.get("SPOTIFY_CLIENT_SECRET", ""),
        "redirect_uri": os.environ.get(
            "SPOTIFY_REDIRECT_URI", "http://127.0.0.1:5000/api/spotify/callback"
        ),
    }
