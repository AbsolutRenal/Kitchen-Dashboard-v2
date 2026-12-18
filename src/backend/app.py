"""Kitchen Dashboard V2 backend: serves the front end and the /api routes.

    python src/backend/app.py            # production server (waitress), port 5000
    KD_DEV=1 python src/backend/app.py   # Flask dev server with auto-reload
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from flask import Flask, jsonify, send_from_directory  # noqa: E402

import config  # noqa: E402
import db  # noqa: E402
from routes import favourites, ideas, recipes, shopping, spotify, weather  # noqa: E402

VERSION = "2.0.0-dev"


def create_app() -> Flask:
    config.load_env_file()
    db.init_db()
    app = Flask(__name__, static_folder=None)
    app.json.ensure_ascii = False
    for bp in (favourites.bp, recipes.bp, spotify.bp, weather.bp, shopping.bp, ideas.bp):
        app.register_blueprint(bp)

    @app.get("/api/health")
    def health():
        return jsonify(status="ok", version=VERSION)

    @app.get("/api/config")
    def front_config():
        # Lets the UI know what is available without exposing any secret.
        return jsonify(
            spotify=bool(os.environ.get("SPOTIFY_CLIENT_ID")),
            demo=os.environ.get("KD_DEMO") == "1",
            ideas=ideas.available(),
            hub=config.hub_settings()["port"] if config.hub_settings()["enabled"] else None,
        )

    @app.get("/", defaults={"path": ""})
    @app.get("/<path:path>")
    def frontend(path: str):
        if path.startswith("api/"):
            return jsonify(error="not_found"), 404
        target = config.FRONTEND_DIR / path
        if path and target.is_file():
            resp = send_from_directory(config.FRONTEND_DIR, path)
        else:
            resp = send_from_directory(config.FRONTEND_DIR, "index.html")
        # The kiosk must never run stale JS after a deploy (BUG-001 lesson).
        resp.headers["Cache-Control"] = "no-cache"
        return resp

    return app


app = create_app()

if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", 5000))
    hub = config.hub_settings()
    if hub["enabled"]:
        from hub import server as hub_server
        hub_server.start_in_thread(config.DB_PATH, hub["host"], hub["port"], hub["token"],
                                   log=lambda *a: print(*a, flush=True))
    if os.environ.get("KD_DEV") == "1":
        app.run(host=host, port=port, debug=True)
    else:
        from waitress import serve
        print(f"Kitchen Dashboard {VERSION} on http://{host}:{port}")
        serve(app, host=host, port=port, threads=8)
