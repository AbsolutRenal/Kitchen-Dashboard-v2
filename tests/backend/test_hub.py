"""kitchen-hub tests (pytest): a real hub on a free port, real WebSocket clients
(the remote and the kiosk), a clock the test moves by hand."""
import asyncio
import base64
import json
import struct
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2] / "src" / "backend"
sys.path.insert(0, str(BACKEND))

from hub import server, wsmini  # noqa: E402

TOKEN = "test-token"


class Clock:
    def __init__(self):
        self.t = 1_800_000_000_000

    def __call__(self):
        return self.t


def run(coro_fn):
    """Runs one async test against a fresh hub. coro_fn(h) gets the helper below."""
    def wrapper(tmp_path):
        async def main():
            db = tmp_path / "dashboard.db"
            with sqlite3.connect(db) as c:   # the table Flask owns
                c.execute("CREATE TABLE shopping (id INTEGER PRIMARY KEY, text TEXT, recipe TEXT, done INTEGER DEFAULT 0)")
            clock = Clock()
            hub, srv, ticker = await server.serve(db, "127.0.0.1", 0, TOKEN, log=lambda *_: None, clock=clock)
            h = Helper(hub, srv.sockets[0].getsockname()[1], clock, db)
            try:
                await coro_fn(h)
            finally:
                for ws in h.sockets:
                    await ws.close()
                ticker.cancel()
                srv.close()
                await srv.wait_closed()
        asyncio.run(main())
    wrapper.__name__ = coro_fn.__name__
    return wrapper


class Helper:
    def __init__(self, hub, port, clock, db):
        self.hub, self.port, self.clock, self.db = hub, port, clock, db
        self.sockets = []

    async def connect(self, device="kitchen-remote", token=TOKEN):
        ws = await wsmini.connect("127.0.0.1", self.port)
        hello = {"type": "hello", "device": device}
        if token is not None:
            hello["token"] = token
        await ws.send(json.dumps(hello))
        self.sockets.append(ws)
        return ws

    async def next_of(self, ws, kind, where=None, timeout=2.0):
        while True:
            text = await asyncio.wait_for(ws.recv(), timeout)
            assert text is not None, f"closed while waiting for {kind}"
            msg = json.loads(text)
            if msg["type"] == kind and (where is None or where(msg)):
                return msg

    async def send(self, ws, **msg):
        await ws.send(json.dumps(msg))
        return await self.next_of(ws, "state")

    def http(self, path):
        return urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=2)

    async def post_voice(self, body: bytes, token=TOKEN):
        """POST /api/voice like the remote: (status, JSON answer)."""
        def go():
            req = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/voice", data=body, method="POST",
                                         headers={"Content-Type": "audio/wav", **({"X-KR-Token": token} if token else {})})
            try:
                with urllib.request.urlopen(req, timeout=5) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())
        return await asyncio.to_thread(go)


def wav(seconds=0.5) -> bytes:
    data = b"\x00\x00" * int(16000 * seconds)
    return (b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
            + b"data" + struct.pack("<I", len(data)) + data)


@run
async def test_remote_needs_the_token_and_gets_a_full_state(h):
    bad = await h.connect(token="nope")
    err = json.loads(await bad.recv())
    assert err["code"] == "unauthorized"
    assert await bad.recv() is None and bad.close_code == 4001
    ws = await h.connect()
    st = await h.next_of(ws, "state")
    assert st["v"] == 1 and st["now"] == h.clock.t
    assert st["utcOffsetMin"] == __import__("time").localtime(h.clock.t / 1000).tm_gmtoff // 60
    assert st["timers"] == [] and st["shopping"] == {"count": 0, "qrVersion": 0}
    assert st["music"]["playing"] is False and st["music"]["artVersion"] == 0


@run
async def test_without_a_token_on_the_pi_remotes_are_refused_but_the_kiosk_works(h):
    h.hub.token = ""
    ws = await h.connect(token="")
    assert "KD_REMOTE_TOKEN" in json.loads(await ws.recv())["message"]
    kiosk = await h.connect(device="kiosk", token=None)
    assert (await h.next_of(kiosk, "state"))["timers"] == []


@run
async def test_timers_start_pause_resume_add_cancel_sorted_by_end(h):
    ws = await h.connect()
    await h.next_of(ws, "state")
    st = await h.send(ws, type="timer", action="start", durationS=600, label="Pâtes")
    st = await h.send(ws, type="timer", action="start", durationS=60, label="Œufs")
    assert [t["label"] for t in st["timers"]] == ["Œufs", "Pâtes"], "most urgent first"
    eggs = st["timers"][0]
    assert eggs["source"] == "remote" and eggs["endsAt"] == h.clock.t + 60_000
    h.clock.t += 20_000
    st = await h.send(ws, type="timer", action="pause", id=eggs["id"])
    t = st["timers"][0]
    assert t["endsAt"] is None and t["pausedRemainingMs"] == 40_000
    st = await h.send(ws, type="timer", action="add", id=eggs["id"], seconds=60)
    assert st["timers"][0]["pausedRemainingMs"] == 100_000
    h.clock.t += 5_000
    st = await h.send(ws, type="timer", action="resume", id=eggs["id"])
    assert st["timers"][0]["endsAt"] == h.clock.t + 100_000
    st = await h.send(ws, type="timer", action="cancel", id=eggs["id"])
    assert [t["label"] for t in st["timers"]] == ["Pâtes"]
    await ws.send(json.dumps({"type": "timer", "action": "pause", "id": "nope"}))
    err = await h.next_of(ws, "error")
    assert err["code"] == "bad_request" and "unknown timer" in err["message"]


@run
async def test_a_finished_timer_rings_once_stays_listed_and_plus_one_minute_restarts_it(h):
    remote = await h.connect()
    kiosk = await h.connect(device="kiosk", token=None)
    await h.next_of(remote, "state"); await h.next_of(kiosk, "state")
    await h.send(remote, type="timer", action="start", durationS=5, label="Thé")
    h.clock.t += 5_000
    done = await h.next_of(kiosk, "timer_done")
    assert done["label"] == "Thé"
    st = await h.next_of(remote, "state")
    assert st["timers"][0]["endsAt"] <= st["now"], "still listed, at zero"
    assert h.hub.k.due_timers() == [], "reported once"
    h.clock.t += 30_000                      # nobody stopped it for 30 s
    st = await h.send(remote, type="timer", action="add", id=done["id"], seconds=60)
    t = st["timers"][0]
    assert t["endsAt"] == h.clock.t + 60_000 and t["durationS"] == 60, "a fresh minute, not 30 s in the past"
    h.clock.t += 60_000
    assert (await h.next_of(remote, "timer_done"))["id"] == done["id"], "rings again"


@run
async def test_the_kiosk_proposes_ids_imports_its_offline_timers_and_both_sides_see_everything(h):
    kiosk = await h.connect(device="kiosk", token=None)
    remote = await h.connect()
    await h.next_of(kiosk, "state"); await h.next_of(remote, "state")
    st = await h.send(kiosk, type="timer", action="start", id="dk1x2", durationS=300, label="Ratatouille · étape 3", source="recipe")
    assert st["timers"][0]["id"] == "dk1x2" and st["timers"][0]["source"] == "recipe"
    st = await h.next_of(remote, "state")
    assert st["timers"][0]["label"] == "Ratatouille · étape 3"
    st = await h.send(kiosk, type="timer", action="start", id="dk1x2", durationS=300)   # a retry
    assert len(st["timers"]) == 1
    st = await h.send(kiosk, type="timer", action="import", timers=[
        {"id": "dk9", "label": "Riz", "durationS": 1080, "endsAt": h.clock.t + 900_000},
        {"id": "dk8", "label": "Sauce", "durationS": 600, "endsAt": None, "pausedRemainingMs": 120_000},
        {"id": "dk1x2", "label": "doublon", "durationS": 9, "endsAt": 1},
        {"id": "bad id!", "label": "x", "durationS": 9, "endsAt": 1},
    ])
    assert [t["label"] for t in st["timers"]] == ["Sauce", "Ratatouille · étape 3", "Riz"]
    await kiosk.send(json.dumps({"type": "timer", "action": "start", "id": "x" * 12, "durationS": 9}))
    assert (await h.next_of(kiosk, "error"))["code"] == "bad_request"


@run
async def test_timers_survive_a_restart_of_the_hub(h):
    ws = await h.connect()
    await h.next_of(ws, "state")
    await h.send(ws, type="timer", action="start", durationS=600, label="Pain")
    k2 = server.Kitchen(h.db, h.clock)
    assert [t["label"] for t in k2.timers()] == ["Pain"]


@run
async def test_shopping_count_follows_the_list_flask_writes(h):
    ws = await h.connect()
    await h.next_of(ws, "state")
    with sqlite3.connect(h.db) as c:
        c.executemany("INSERT INTO shopping (text, done) VALUES (?, ?)", [("lait", 0), ("œufs", 0), ("sel", 1)])
    st = await h.next_of(ws, "state", timeout=3)
    assert st["shopping"]["count"] == 2, "only the items still to buy"


@run
async def test_music_commands_go_to_the_kiosk_which_answers_with_its_state_and_cover(h):
    remote = await h.connect()
    await h.next_of(remote, "state")
    await remote.send(json.dumps({"type": "music", "action": "toggle"}))
    assert "not connected" in (await h.next_of(remote, "error"))["message"]
    kiosk = await h.connect(device="kiosk", token=None)
    await h.next_of(kiosk, "state")
    await remote.send(json.dumps({"type": "music", "action": "volume", "value": 60}))
    cmd = await h.next_of(kiosk, "music")
    assert cmd == {"type": "music", "action": "volume", "value": 60}
    await remote.send(json.dumps({"type": "music", "action": "volume", "value": 160}))
    assert (await h.next_of(remote, "error"))["code"] == "bad_request"
    await kiosk.send(json.dumps({"type": "music_state", "playing": True, "track": "Le Vent Nous Portera",
                                 "artist": "Noir Désir", "positionMs": 1000, "durationMs": 288000,
                                 "volume": 60, "liked": True, "device": "Kitchen Dashboard"}))
    st = await h.next_of(remote, "state")
    assert st["music"]["track"] == "Le Vent Nous Portera" and st["music"]["volume"] == 60
    h.clock.t += 4000
    assert h.hub.k.state()["music"]["positionMs"] == 5000, "position extrapolated while playing"
    # cover: the kiosk renders 16x16 RGB565 (300 in real life), the remote downloads it at any size
    pixels = bytes(i % 256 for i in range(16 * 16 * 2))
    await kiosk.send(json.dumps({"type": "art", "key": "spotify:track:1", "size": 16,
                                 "rgb565": base64.b64encode(pixels).decode()}))
    st = await h.next_of(remote, "state")
    assert st["music"]["artVersion"] > 1000, "versions start from the clock: never reused after a restart"
    body = await asyncio.to_thread(lambda: h.http("/api/remote/art.rgb565?size=16").read())
    assert body == pixels
    body = await asyncio.to_thread(lambda: h.http("/api/remote/art.rgb565?size=32").read())
    assert len(body) == 32 * 32 * 2 and body[:4] == pixels[:2] * 2, "nearest neighbour"
    await kiosk.send(json.dumps({"type": "art", "size": 8, "rgb565": "AAAA"}))
    assert (await h.next_of(kiosk, "error"))["code"] == "bad_request"


@run
async def test_the_next_and_previous_tracks_and_their_covers_reach_the_remote_ahead_of_a_swipe(h):
    remote = await h.connect()
    await h.next_of(remote, "state")
    kiosk = await h.connect(device="kiosk", token=None)
    await h.next_of(kiosk, "state")

    def art(key, byte):
        return json.dumps({"type": "art", "key": key, "size": 16, "rgb565": base64.b64encode(bytes([byte]) * 512).decode()})

    for key, byte in (("u:now", 1), ("u:next", 2), ("u:prev", 3)):
        await kiosk.send(art(key, byte))
    await kiosk.send(art("u:next2", 4))
    await kiosk.send(json.dumps({"type": "music_state", "playing": True, "track": "Now", "artist": "A", "artKey": "u:now",
                                 "next": [{"track": "Next", "artist": "B", "artKey": "u:next"},
                                          {"track": "After", "artKey": "u:next2"}, {"track": "Later"}, {"track": "Too far"}],
                                 "prev": {"track": "Before", "artist": "C", "artKey": "u:prev"}}))   # one alone: accepted
    m = (await h.next_of(remote, "state", lambda s: s["music"]["track"] == "Now"))["music"]
    assert [t["track"] for t in m["next"]] == ["Next", "After", "Later"], "3 at most, nearest first"
    assert m["next"][2]["artVersion"] == 0, "no cover yet"
    assert m["prev"][0]["artist"] == "C"
    m["next"], m["prev"] = m["next"][0], m["prev"][0]
    assert len({m["artVersion"], m["next"]["artVersion"], m["prev"]["artVersion"]}) == 3, "one version per cover"
    for version, byte in ((m["next"]["artVersion"], 2), (m["prev"]["artVersion"], 3), (0, 1)):
        body = await asyncio.to_thread(lambda: h.http(f"/api/remote/art.rgb565?size=16&v={version}").read())
        assert body == bytes([byte]) * 512
    # the swipe happened: the cover the remote fetched ahead keeps its version
    await kiosk.send(json.dumps({"type": "music_state", "playing": True, "track": "Next", "artKey": "u:next",
                                 "prev": [{"track": "Now", "artKey": "u:now"}]}))
    m2 = (await h.next_of(remote, "state", lambda s: s["music"]["track"] == "Next"))["music"]
    assert m2["artVersion"] == m["next"]["artVersion"] and m2["prev"][0]["artVersion"] == m["artVersion"]
    assert m2["next"] == [] and "artKey" not in m2
    await kiosk.send(art("u:next", 2))   # sent again (the kiosk reconnected): nothing to download again
    await kiosk.send(json.dumps({"type": "music_state", "playing": False, "track": "Next", "artKey": "u:next"}))
    m3 = (await h.next_of(remote, "state", lambda s: not s["music"]["playing"]))["music"]
    assert m3["artVersion"] == m2["artVersion"]


@run
async def test_the_kiosk_role_needs_this_machine_and_remotes_cannot_fake_kiosk_messages(h):
    remote = await h.connect()
    await h.next_of(remote, "state")
    await remote.send(json.dumps({"type": "music_state", "track": "piraté"}))
    assert (await h.next_of(remote, "error"))["code"] == "bad_request"
    assert h.hub.k.music is None


@run
async def test_large_messages_and_health(h):
    kiosk = await h.connect(device="kiosk", token=None)
    await h.next_of(kiosk, "state")
    size = 300                                       # a real cover: 180 KB raw, 240 KB in base64
    await kiosk.send(json.dumps({"type": "art", "size": size, "rgb565": base64.b64encode(b"\x12\x34" * size * size).decode()}))
    st = await h.next_of(kiosk, "state")
    assert st["music"]["artVersion"] > 0
    health = json.loads(await asyncio.to_thread(lambda: h.http("/health").read()))
    assert health == {"ok": True, "remotes": 0, "kiosks": 1}


@run
async def test_voice_adds_what_was_said_to_the_shopping_list_and_undo_removes_it(h):
    heard = iter(["Il faut du lait, des œufs et deux baguettes.", "Euh... merci.", "du sel"])
    h.hub.transcribe = lambda data: next(heard)
    with sqlite3.connect(h.db) as c:
        c.execute("INSERT INTO shopping (text, done) VALUES ('sel', 0)")   # already to buy
    remote = await h.connect()
    await h.next_of(remote, "state")
    assert (await h.post_voice(wav(), token="nope"))[0] == 401
    assert (await h.post_voice(b"not a wav"))[0] == 400
    status, answer = await h.post_voice(wav())
    assert status == 200 and answer["items"] == ["lait", "œufs", "2 baguettes"] and answer["undoToken"]
    added = await h.next_of(remote, "shopping_added")
    assert added["heard"].startswith("Il faut") and added["items"] == answer["items"]
    st = await h.next_of(remote, "state", lambda s: s["shopping"]["count"] == 4)
    status, answer2 = await h.post_voice(wav())
    assert status == 422 and answer2["error"] == "not_understood"
    status, answer3 = await h.post_voice(wav())
    assert status == 200, "already on the list: nothing new, but understood"
    await remote.send(json.dumps({"type": "shopping", "action": "undo", "undoToken": answer3["undoToken"]}))
    st = await h.next_of(remote, "state")
    assert st["shopping"]["count"] == 4, "undoing a duplicate removes nothing that was there before"
    await remote.send(json.dumps({"type": "shopping", "action": "undo", "undoToken": answer["undoToken"]}))
    st = await h.next_of(remote, "state", lambda s: s["shopping"]["count"] == 1)
    with sqlite3.connect(h.db) as c:
        assert [r[0] for r in c.execute("SELECT text FROM shopping")] == ["sel"]


@run
async def test_voice_without_whisper_says_so(h):
    h.hub.transcribe = None
    server.voice.WHISPER_DIR = h.db.parent / "no-whisper-here"
    status, answer = await h.post_voice(wav())
    assert status == 503 and answer["error"] == "no_transcriber"


def test_voice_ignores_what_whisper_writes_for_non_speech_and_silence():
    v = server.voice
    assert v.items_from("[Musique]") == [] and v.items_from("(musique) ♪") == []
    assert v.items_from("[Musique] Il faut du lait. *rires*") == ["lait"]
    assert v.clean(" [Musique]\n du beurre ") == "du beurre"
    assert v.is_silent(wav())
    loud = bytearray(wav())
    loud[44:] = struct.pack("<h", 3000) * ((len(loud) - 44) // 2)
    assert not v.is_silent(bytes(loud))


@run
async def test_the_shopping_list_qr_code_for_the_remote_is_the_dashboards(h):
    import qrcode
    from routes.shopping import as_text
    remote = await h.connect()
    st = await h.next_of(remote, "state")
    assert st["shopping"] == {"count": 0, "qrVersion": 0}
    with sqlite3.connect(h.db) as c:
        c.execute("INSERT INTO shopping (text, done) VALUES ('lait', 0)")
        c.execute("INSERT INTO shopping (text, recipe, done) VALUES ('2 courgettes', 'Ratatouille', 0)")
        c.execute("INSERT INTO shopping (text, done) VALUES ('pain', 1)")   # bought: not on the code
    st = await h.next_of(remote, "state", lambda s: s["shopping"]["count"] == 2)
    v = st["shopping"]["qrVersion"]
    assert v > 0
    body = await asyncio.to_thread(lambda: h.http(f"/api/remote/shopping-qr.bin?v={v}").read())
    qr = qrcode.QRCode(border=0, error_correction=qrcode.constants.ERROR_CORRECT_L)
    qr.add_data(as_text([{"text": "lait", "recipe": None, "done": False},
                         {"text": "2 courgettes", "recipe": "Ratatouille", "done": False}]))
    qr.make(fit=True)
    m = qr.get_matrix()
    n = body[0]
    assert n == len(m) and len(body) == 1 + (n * n + 7) // 8
    assert all(bool(body[1 + (y * n + x) // 8] & (0x80 >> ((y * n + x) % 8))) == m[y][x]
               for y in range(n) for x in range(n))
    with pytest.raises(urllib.error.HTTPError):
        await asyncio.to_thread(lambda: h.http(f"/api/remote/shopping-qr.bin?v={v + 1}"))   # an old list
