"""SQLite access. Keeps the V1 `favourites` table and upgrades it in place."""
from __future__ import annotations

import json
import sqlite3

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS favourites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    url        TEXT NOT NULL,
    thumbnail  TEXT,
    source     TEXT,
    tag        TEXT,
    emoji      TEXT,
    saved_at   DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS shopping (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    text       TEXT NOT NULL,
    recipe     TEXT,
    done       INTEGER NOT NULL DEFAULT 0,
    added_at   DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ai_usage (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    at            DATETIME DEFAULT (datetime('now', 'localtime')),
    model         TEXT,
    input_tokens  INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd      REAL NOT NULL DEFAULT 0
);
"""

# V2 additions, applied once each with ALTER TABLE (V1 databases keep their rows).
MIGRATIONS = {
    "recipe_json": "ALTER TABLE favourites ADD COLUMN recipe_json TEXT",
    "total_time": "ALTER TABLE favourites ADD COLUMN total_time INTEGER",
}


def connect() -> sqlite3.Connection:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(favourites)")}
        for col, sql in MIGRATIONS.items():
            if col not in cols:
                conn.execute(sql)


def favourite_to_dict(row: sqlite3.Row, full: bool = False) -> dict:
    d = dict(row)
    raw = d.pop("recipe_json", None)
    d["has_recipe"] = bool(raw)
    if full and raw:
        d["recipe"] = json.loads(raw)
    return d
