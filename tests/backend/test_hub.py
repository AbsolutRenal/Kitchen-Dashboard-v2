"""kitchen-hub tests (pytest): a real hub on a free port, real WebSocket clients
(the remote and the kiosk), a clock the test moves by hand."""
import asyncio
import base64
import json
import sqlite3
import sys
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

    async def next_of(self, ws, kind, timeout=2.0):
        while True:
            text = await asyncio.wait_for(ws.recv(), timeout)
            assert text is not None, f"closed while waiting for {kind}"
            msg = json.loads(text)
            if msg["type"] == kind:
                return msg

    async def send(self, ws, **msg):
        await ws.send(json.dumps(msg))
        return await self.next_of(ws, "state")

    def http(self, path):
        return urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=2)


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
    assert st["timers"] == [] and st["shopping"] == {"count": 0}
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
    assert st["shopping"] == {"count": 2}, "only the items still to buy"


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
    assert st["music"]["artVersion"] == 1
    body = await asyncio.to_thread(lambda: h.http("/api/remote/art.rgb565?size=16").read())
    assert body == pixels
    body = await asyncio.to_thread(lambda: h.http("/api/remote/art.rgb565?size=32").read())
    assert len(body) == 32 * 32 * 2 and body[:4] == pixels[:2] * 2, "nearest neighbour"
    await kiosk.send(json.dumps({"type": "art", "size": 8, "rgb565": "AAAA"}))
    assert (await h.next_of(kiosk, "error"))["code"] == "bad_request"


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
    assert st["music"]["artVersion"] == 1
    health = json.loads(await asyncio.to_thread(lambda: h.http("/health").read()))
    assert health == {"ok": True, "remotes": 0, "kiosks": 1}
