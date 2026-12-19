"""kitchen-hub: the real-time side of the dashboard, for the Kitchen Remote (a round
ESP32 touch remote) and the kiosk page itself. Protocol v1: see the Kitchen Remote
repository, protocol/README.md.

- WebSocket on :8765/ws. Clients say `hello` first:
    remote: {"type":"hello","device":"kitchen-remote","token":"<KD_REMOTE_TOKEN>"}
    kiosk:  {"type":"hello","device":"kiosk"}   (only from this machine, no token)
- The hub owns the kitchen timers (SQLite table `timers`, same database as Flask)
  and sends the whole state on every change and every 15 s.
- Music: the kiosk page plays Spotify. It publishes its state (`music_state`,
  with the next and previous tracks, and `art` for each of their covers) and
  executes the remote's commands, which the hub relays to it.
- Shopping: the hub watches the count of items still to buy (Flask writes the list).
  Voice: POST /api/voice (WAV, X-KR-Token) is transcribed (whisper.cpp, voice.py),
  its items added to the same list, `shopping_added` broadcast; `shopping undo`
  removes them again (the remote offers it for 5 s).
- HTTP on the same port: GET /api/remote/art.rgb565?size=N[&v=artVersion] (a cover,
  raw RGB565 LE; without v, the playing track's), GET /api/remote/shopping-qr.bin?v=
  (the shopping list's QR code, the dashboard's own, as modules; state.shopping.qrVersion),
  POST /api/voice, GET /health.

Runs in a thread of the Flask process (`start_in_thread`), with its own asyncio
loop and its own SQLite connection: nothing else to deploy.
"""
from __future__ import annotations

import asyncio
import base64
import json
import re
import sqlite3
import threading
import time
import zlib
from pathlib import Path
from typing import Callable

from . import voice, wsmini


def shopping_as_text(items: list[dict]) -> str:
    """The dashboard's text for the list's QR code (routes/shopping.py), imported late:
    the hub's tests and tools do not need Flask."""
    from routes.shopping import as_text
    return as_text(items)

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,11}$")   # the remote keeps ids in 12 bytes
LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS timers (
    id                TEXT PRIMARY KEY,
    label             TEXT NOT NULL,
    duration_s        INTEGER NOT NULL,
    ends_at           INTEGER,            -- ms since the epoch; NULL while paused
    paused_remaining  INTEGER,            -- ms; set while paused
    source            TEXT NOT NULL DEFAULT 'dashboard',
    done              INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL
);
"""
MUSIC_FIELDS = {"playing": bool, "track": str, "artist": str, "positionMs": int, "durationMs": int,
                "volume": int, "liked": bool, "device": str, "artKey": str}
ARTS_KEPT = 12  # covers kept (playing track, 3 neighbours each side, a few recent ones): 180 KB each
NEAR = 3        # neighbours kept each side


def now_ms() -> int:
    return int(time.time() * 1000)


class BadRequest(ValueError):
    pass


class Kitchen:
    """The state: timers (persisted), music (as the kiosk last told), shopping count."""

    def __init__(self, db_path: Path, clock: Callable[[], int] = now_ms):
        self.clock = clock
        self.conn = sqlite3.connect(db_path)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.next_id = 1
        self.music: dict | None = None
        self.music_at = 0
        # covers by key (the kiosk's image url), oldest first: key -> (version, size, rgb565)
        self.arts: dict[str, tuple[int, int, bytes]] = {}
        # Version of the last cover received. It starts from the clock, so that after a
        # restart of the hub a remote that stayed on never mistakes a new cover for
        # one it has kept under the same number.
        self.art_version = (int(time.time()) % 1_000_000) * 1000
        self.near: dict = {}      # "next" / "prev" -> {"track", "artist", "artKey"}
        self.shopping_count = 0
        self.shopping_text = ""      # the list as its QR code carries it (routes.shopping.as_text)
        self.shopping_qr_version = 0   # changes with that text; 0: nothing to buy
        self.undo: dict[str, tuple[list[int], int]] = {}   # token -> (shopping ids added, expiry ms)
        self.undo_ids = 0

    # ----- timers -----
    def timers(self) -> list[dict]:
        rows = self.conn.execute("SELECT * FROM timers").fetchall()
        out = [{
            "id": r["id"], "label": r["label"], "durationS": r["duration_s"],
            "endsAt": r["ends_at"], "pausedRemainingMs": r["paused_remaining"], "source": r["source"],
        } for r in rows]
        # most urgent first: the order of the remote's rings
        return sorted(out, key=lambda t: (t["endsAt"] if t["endsAt"] is not None else self.clock() + t["pausedRemainingMs"], t["id"]))

    def _timer(self, tid) -> sqlite3.Row:
        row = self.conn.execute("SELECT * FROM timers WHERE id = ?", (tid,)).fetchone()
        if row is None:
            raise BadRequest(f"unknown timer {tid!r}")
        return row

    def _new_id(self) -> str:
        while True:
            tid = f"t{self.next_id}"
            self.next_id += 1
            if not self.conn.execute("SELECT 1 FROM timers WHERE id = ?", (tid,)).fetchone():
                return tid

    @staticmethod
    def _seconds(value, name) -> int:
        if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 24 * 3600:
            raise BadRequest(f"{name} must be an integer between 1 and 86400")
        return value

    @staticmethod
    def _label(value) -> str:
        return (str(value or "").strip() or "Minuteur")[:60]

    def _insert(self, tid, label, duration_s, ends_at, paused, source):
        self.conn.execute(
            "INSERT INTO timers (id, label, duration_s, ends_at, paused_remaining, source, done, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (tid, label, duration_s, ends_at, paused, source,
             int(ends_at is not None and ends_at <= self.clock()), self.clock()))

    def timer_command(self, msg: dict, source: str) -> None:
        action = msg.get("action")
        now = self.clock()
        with self.conn:
            if action == "start":
                seconds = self._seconds(msg.get("durationS"), "durationS")
                tid = msg.get("id")
                if tid is None:
                    tid = self._new_id()
                elif not isinstance(tid, str) or not ID_RE.match(tid):
                    raise BadRequest("id: 1 to 11 letters, digits, - or _")
                elif self.conn.execute("SELECT 1 FROM timers WHERE id = ?", (tid,)).fetchone():
                    return   # already started (a retry): nothing to do
                src = msg.get("source") if msg.get("source") in ("remote", "dashboard", "recipe") else source
                self._insert(tid, self._label(msg.get("label")), seconds, now + seconds * 1000, None, src)
                return
            if action == "import":
                # the kiosk hands over timers it ran alone while the hub was away
                for t in msg.get("timers") or []:
                    if not isinstance(t, dict) or not ID_RE.match(str(t.get("id", ""))):
                        continue
                    if self.conn.execute("SELECT 1 FROM timers WHERE id = ?", (t["id"],)).fetchone():
                        continue
                    seconds = self._seconds(t.get("durationS"), "durationS")
                    ends, paused = t.get("endsAt"), t.get("pausedRemainingMs")
                    if paused is not None:
                        ends, paused = None, max(0, int(paused))
                    elif not isinstance(ends, int):
                        continue
                    self._insert(t["id"], self._label(t.get("label")), seconds, ends, paused,
                                 t.get("source") if t.get("source") in ("remote", "dashboard", "recipe") else "dashboard")
                return
            t = self._timer(msg.get("id"))
            if action == "cancel":
                self.conn.execute("DELETE FROM timers WHERE id = ?", (t["id"],))
            elif action == "pause":
                if t["paused_remaining"] is None:
                    self.conn.execute("UPDATE timers SET paused_remaining = ?, ends_at = NULL WHERE id = ?",
                                      (max(0, t["ends_at"] - now), t["id"]))
            elif action == "resume":
                if t["paused_remaining"] is not None:
                    self.conn.execute("UPDATE timers SET ends_at = ?, paused_remaining = NULL, done = 0 WHERE id = ?",
                                      (now + t["paused_remaining"], t["id"]))
            elif action == "add":
                extra = self._seconds(msg.get("seconds", 60), "seconds")
                if t["paused_remaining"] is not None:
                    self.conn.execute("UPDATE timers SET paused_remaining = paused_remaining + ?, duration_s = duration_s + ? WHERE id = ?",
                                      (extra * 1000, extra, t["id"]))
                elif t["ends_at"] <= now:
                    # a finished timer starts again for `extra` (the alarm's « +1 min »)
                    self.conn.execute("UPDATE timers SET ends_at = ?, duration_s = ?, done = 0 WHERE id = ?",
                                      (now + extra * 1000, extra, t["id"]))
                else:
                    self.conn.execute("UPDATE timers SET ends_at = ends_at + ?, duration_s = duration_s + ? WHERE id = ?",
                                      (extra * 1000, extra, t["id"]))
            else:
                raise BadRequest(f"unknown timer action {action!r}")

    def due_timers(self) -> list[sqlite3.Row]:
        """Timers that just ended; each one is reported once."""
        with self.conn:
            rows = self.conn.execute("SELECT * FROM timers WHERE done = 0 AND ends_at IS NOT NULL AND ends_at <= ?",
                                     (self.clock(),)).fetchall()
            for r in rows:
                self.conn.execute("UPDATE timers SET done = 1 WHERE id = ?", (r["id"],))
        return rows

    # ----- shopping -----
    def refresh_shopping(self) -> bool:
        try:
            (n,) = self.conn.execute("SELECT COUNT(*) FROM shopping WHERE done = 0").fetchone()
        except sqlite3.OperationalError:   # table not created yet (Flask creates it)
            n = 0
        try:
            rows = self.conn.execute("SELECT text, recipe, done FROM shopping ORDER BY done, id").fetchall()
        except sqlite3.OperationalError:
            rows = []
        text = shopping_as_text([{"text": r[0], "recipe": r[1], "done": bool(r[2])} for r in rows]) if n else ""
        version = zlib.crc32(text.encode()) & 0x7FFFFFFF or 1 if text else 0
        changed = n != self.shopping_count or version != self.shopping_qr_version
        self.shopping_count, self.shopping_text, self.shopping_qr_version = n, text, version
        return changed

    def shopping_qr(self, version: int) -> bytes | None:
        """The list's QR code (the dashboard's: same text, error correction L), for the remote:
        one byte N (modules a side), then N×N bits row by row, most significant first; no
        quiet zone (the remote draws it). None if `version` is not the current list."""
        if not self.shopping_text or version != self.shopping_qr_version:
            return None
        import qrcode   # the dashboard's own dependency (routes/shopping.py)
        qr = qrcode.QRCode(border=0, error_correction=qrcode.constants.ERROR_CORRECT_L)
        qr.add_data(self.shopping_text)
        qr.make(fit=True)
        m = qr.get_matrix()
        n = len(m)
        bits = bytearray((n * n + 7) // 8)
        for i, on in enumerate(c for row in m for c in row):
            if on:
                bits[i // 8] |= 0x80 >> (i % 8)
        return bytes([n]) + bytes(bits)

    def add_shopping(self, items: list[str]) -> str:
        """Adds what is not on the list yet (to buy), as the dashboard does. Returns
        an undo token for the rows really added."""
        ids = []
        with self.conn:
            for text in items:
                text = text.strip()[:200]
                dup = self.conn.execute("SELECT 1 FROM shopping WHERE text = ? AND recipe IS NULL AND done = 0",
                                        (text,)).fetchone()
                if text and not dup:
                    ids.append(self.conn.execute("INSERT INTO shopping (text) VALUES (?)", (text,)).lastrowid)
        now = self.clock()
        self.undo = {k: v for k, v in self.undo.items() if v[1] > now}
        self.undo_ids += 1
        token = f"u{self.undo_ids}"
        self.undo[token] = (ids, now + 60_000)
        self.refresh_shopping()
        return token

    def undo_shopping(self, token) -> None:
        ids, _ = self.undo.pop(token, ([], 0)) if isinstance(token, str) else ([], 0)
        with self.conn:
            for i in ids:
                self.conn.execute("DELETE FROM shopping WHERE id = ?", (i,))
        self.refresh_shopping()

    # ----- music (from the kiosk) -----
    def set_music(self, msg: dict) -> None:
        m = {}
        for key, kind in MUSIC_FIELDS.items():
            v = msg.get(key)
            if isinstance(v, kind) and not (kind is int and isinstance(v, bool)):
                m[key] = v
        m.setdefault("playing", False)
        m.setdefault("track", "")
        m.setdefault("artist", "")
        m["volume"] = max(0, min(100, m.get("volume", 0)))
        # the tracks a « next » / « previous » would play, so the remote shows them at once
        near = {}
        for side in ("next", "prev"):
            items = msg.get(side)
            items = [items] if isinstance(items, dict) else items if isinstance(items, list) else []
            near[side] = [{k: t[k] for k in ("track", "artist", "artKey") if isinstance(t.get(k), str)}
                          for t in items[:NEAR] if isinstance(t, dict) and isinstance(t.get("track"), str) and t["track"]]
        self.music, self.music_at, self.near = m, self.clock(), near

    def set_art(self, msg: dict) -> None:
        size = msg.get("size")
        if not isinstance(size, int) or not 16 <= size <= 466:
            raise BadRequest("art size must be 16-466")
        data = base64.b64decode(msg.get("rgb565") or "", validate=True)
        if len(data) != size * size * 2:
            raise BadRequest("art: size x size x 2 bytes expected")
        key = msg.get("key") if isinstance(msg.get("key"), str) else ""
        old = self.arts.pop(key, None)
        if old and old[1] == size and old[2] == data:
            self.arts[key] = old   # the same cover again (the kiosk reconnected): same version, no new download
            return
        self.art_version += 1
        self.arts[key] = (self.art_version, size, data)
        while len(self.arts) > ARTS_KEPT:
            self.arts.pop(next(iter(self.arts)))

    def art_of(self, key: str | None) -> int:
        """Version of the cover with this key (0: not received)."""
        a = self.arts.get(key) if key is not None else None
        return a[0] if a else 0

    def current_art(self) -> int:
        key = (self.music or {}).get("artKey")
        if key is not None:
            return self.art_of(key)
        return self.art_version if self.arts else 0   # a kiosk that names no key: its last cover

    def art_rgb565(self, size: int, version: int = 0) -> bytes | None:
        """The cover with this version, or the playing track's (version 0), at size x size."""
        version = version or self.current_art()
        found = next((a for a in self.arts.values() if a[0] == version), None)
        if found is None:
            return None
        _, n, src = found
        if size == n:
            return src
        # nearest neighbour: good enough for a 1.75" screen, no imaging library needed
        cols = [x * n // size * 2 for x in range(size)]
        rows = []
        for y in range(size):
            base = (y * n // size) * n * 2
            rows.append(b"".join(src[base + c:base + c + 2] for c in cols))
        return b"".join(rows)

    def music_state(self) -> dict:
        m = dict(self.music or {"playing": False, "track": "", "artist": "", "volume": 0})
        pos = m.get("positionMs", 0)
        if m.get("playing"):
            pos += self.clock() - self.music_at
        if m.get("durationMs"):
            pos = min(pos, m["durationMs"])
        m.update(positionMs=pos, durationMs=m.get("durationMs", 0), artVersion=self.current_art(),
                 liked=m.get("liked", False), device=m.get("device", ""))
        m.pop("artKey", None)
        for side, items in self.near.items():   # nearest first
            m[side] = [{"track": t["track"], "artist": t.get("artist", ""), "artVersion": self.art_of(t.get("artKey"))}
                       for t in items]
        return m

    # ----- snapshot -----
    def state(self) -> dict:
        now = self.clock()
        return {"type": "state", "v": 1, "now": now,
                "utcOffsetMin": time.localtime(now / 1000).tm_gmtoff // 60,   # the remote has no time zone
                "music": self.music_state(),
                "timers": self.timers(), "shopping": {"count": self.shopping_count, "qrVersion": self.shopping_qr_version}}


class Hub:
    def __init__(self, kitchen: Kitchen, token: str, log=print, transcribe: voice.Transcriber | None = None):
        self.k = kitchen
        self.token = token
        self.log = log
        self.transcribe = transcribe   # None: whisper.cpp if installed (looked up on each request)
        self.remotes: set = set()
        self.kiosks: set = set()

    async def send(self, ws, msg: dict) -> None:
        try:
            await ws.send(json.dumps(msg, ensure_ascii=False))
        except (wsmini.ConnectionClosed, ConnectionError):
            self.remotes.discard(ws)
            self.kiosks.discard(ws)

    async def broadcast(self, msg: dict) -> None:
        for ws in list(self.remotes | self.kiosks):
            await self.send(ws, msg)

    async def handle(self, reader, writer):
        try:
            (method, path, *_), headers = await wsmini.read_http_head(reader)
        except (asyncio.IncompleteReadError, ValueError, ConnectionError):
            writer.close()
            return
        if path.split("?")[0] == "/ws" and await wsmini.server_handshake(writer, headers):
            peer = (writer.get_extra_info("peername") or ("?",))[0]
            await self.session(wsmini.WebSocket(reader, writer), peer)
        else:
            await self.http(method, path, writer, reader, headers)

    async def session(self, ws, peer: str):
        try:
            hello = json.loads(await asyncio.wait_for(ws.recv(), 10) or "")
        except (ValueError, asyncio.TimeoutError):
            hello = {}
        device = hello.get("device", "?") if isinstance(hello, dict) else "?"
        kiosk = device == "kiosk" and peer in LOOPBACK
        remote = (isinstance(hello, dict) and hello.get("type") == "hello" and not kiosk
                  and bool(self.token) and hello.get("token") == self.token)
        if not (kiosk or remote):
            why = "KD_REMOTE_TOKEN is not set on the Pi" if not self.token else "hello with a valid token expected first"
            await self.send(ws, {"type": "error", "code": "unauthorized", "message": why})
            await ws.close(4001, "unauthorized")
            return
        group = self.kiosks if kiosk else self.remotes
        group.add(ws)
        self.log(f"hub: + {device} ({peer})")
        await self.send(ws, self.k.state())
        while (text := await ws.recv()) is not None:
            await self.command(ws, text, kiosk)
        group.discard(ws)
        self.log(f"hub: - {device} ({peer})")

    async def command(self, ws, text: str, kiosk: bool):
        try:
            msg = json.loads(text)
            if not isinstance(msg, dict):
                raise BadRequest("a JSON object expected")
            kind = msg.get("type")
            if kind == "ping":
                await self.send(ws, {"type": "pong", "now": self.k.clock()})
                return
            if kind == "timer":
                self.k.timer_command(msg, "dashboard" if kiosk else "remote")
            elif kind == "music" and not kiosk:
                if not self.kiosks:
                    raise BadRequest("the dashboard's player is not connected")
                if msg.get("action") == "volume" and not (isinstance(msg.get("value"), int) and 0 <= msg["value"] <= 100):
                    raise BadRequest("volume value must be an integer 0-100")
                for k in list(self.kiosks):   # the kiosk plays; it answers with a music_state
                    await self.send(k, {"type": "music", "action": msg.get("action"), "value": msg.get("value")})
                return
            elif kind == "music_state" and kiosk:
                self.k.set_music(msg)
            elif kind == "art" and kiosk:
                self.k.set_art(msg)
            elif kind == "shopping" and msg.get("action") == "undo":
                self.k.undo_shopping(msg.get("undoToken"))
            else:
                raise BadRequest(f"unknown message type {kind!r}")
        except (BadRequest, ValueError, TypeError) as e:   # json errors are ValueErrors
            await self.send(ws, {"type": "error", "code": "bad_request", "message": str(e)})
            return
        await self.broadcast(self.k.state())

    async def voice(self, reader, headers) -> tuple[str, dict]:
        """POST /api/voice: (HTTP status, JSON answer)."""
        try:
            length = int(headers.get("content-length", "0"))
        except ValueError:
            length = -1
        if not 0 < length <= 2_000_000:
            return "400 Bad Request", {"error": "a WAV body of at most 2 MB is expected"}
        wav = await reader.readexactly(length)
        if not self.token or headers.get("x-kr-token") != self.token:
            return "401 Unauthorized", {"error": "unauthorized"}
        if not voice.is_wav(wav):
            return "400 Bad Request", {"error": "a WAV body is expected"}
        transcribe = self.transcribe or voice.default_transcriber()
        if transcribe is None:
            return "503 Service Unavailable", {"error": "no_transcriber",
                                               "message": "whisper.cpp is not installed on the Pi"}
        started = time.monotonic()
        try:
            heard = await asyncio.to_thread(transcribe, wav)
        except Exception as e:   # a crash or a timeout of whisper: the remote says it did not understand
            self.log(f"hub: voice transcription failed: {e!r}")
            return "502 Bad Gateway", {"error": "transcription_failed"}
        items = voice.items_from(heard)
        self.log(f"hub: voice {len(wav)} bytes, {time.monotonic() - started:.1f} s -> {heard!r} -> {items}")
        if not items:
            return "422 Unprocessable Entity", {"error": "not_understood", "heard": heard}
        token = self.k.add_shopping(items)
        answer = {"heard": heard, "items": items, "undoToken": token}
        await self.broadcast({"type": "shopping_added", **answer})
        await self.broadcast(self.k.state())
        return "200 OK", answer

    async def http(self, method: str, path: str, writer, reader=None, headers=None):
        route, _, query = path.partition("?")
        params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        status, ctype, body = "404 Not Found", "application/json", b'{"error":"not_found"}'
        if method == "POST" and route == "/api/voice" and reader is not None:
            try:
                status, answer = await self.voice(reader, headers or {})
            except (asyncio.IncompleteReadError, ConnectionError):
                writer.close()
                return
            body = json.dumps(answer, ensure_ascii=False).encode()
        elif method == "GET" and route == "/health":
            status, body = "200 OK", json.dumps({"ok": True, "remotes": len(self.remotes), "kiosks": len(self.kiosks)}).encode()
        elif method == "GET" and route == "/api/remote/art.rgb565":
            try:
                size = max(16, min(466, int(params.get("size", "300"))))
                version = int(params.get("v", "0"))
            except ValueError:
                size, version = 300, 0
            art = self.k.art_rgb565(size, version)
            if art is not None:
                status, ctype, body = "200 OK", "application/octet-stream", art
        elif method == "GET" and route == "/api/remote/shopping-qr.bin":
            try:
                qr = self.k.shopping_qr(int(params.get("v", "0")))
            except ValueError:
                qr = None
            if qr is not None:
                status, ctype, body = "200 OK", "application/octet-stream", qr
        writer.write(f"HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
                     "Cache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)
        try:
            await writer.drain()
        finally:
            writer.close()

    async def ticker(self, every=0.2, resync=15.0):
        last_sync = last_shop = time.monotonic()
        while True:
            await asyncio.sleep(every)
            changed = False
            for t in self.k.due_timers():
                self.log(f"hub: timer done {t['label']}")
                await self.broadcast({"type": "timer_done", "id": t["id"], "label": t["label"]})
                changed = True
            if time.monotonic() - last_shop >= 1.0:
                last_shop = time.monotonic()
                changed |= self.k.refresh_shopping()
            if changed or time.monotonic() - last_sync > resync:
                last_sync = time.monotonic()
                await self.broadcast(self.k.state())


async def serve(db_path: Path, host="0.0.0.0", port=8765, token="", log=print, clock=now_ms, transcribe=None):
    """Starts the hub. Returns (hub, server, ticker task)."""
    kitchen = Kitchen(db_path, clock)
    kitchen.refresh_shopping()
    hub = Hub(kitchen, token, log, transcribe)
    server = await asyncio.start_server(hub.handle, host, port)
    return hub, server, asyncio.create_task(hub.ticker())


def start_in_thread(db_path: Path, host: str, port: int, token: str, log=print) -> threading.Thread:
    """Runs the hub next to waitress, in a daemon thread with its own event loop."""
    def run():
        async def main():
            try:
                _, server, ticker = await serve(db_path, host, port, token, log)
            except OSError as e:   # port taken: the dashboard still works, timers stay in the browser
                log(f"hub: cannot listen on {host}:{port} ({e}); the dashboard runs without it")
                return
            log(f"hub: ws://{host}:{port}/ws" + ("" if token else " (no KD_REMOTE_TOKEN: remotes refused)"))
            async with server:
                await asyncio.gather(server.serve_forever(), ticker)
        asyncio.run(main())

    th = threading.Thread(target=run, name="kitchen-hub", daemon=True)
    th.start()
    return th
