import asyncio

from app.music import Music, _song


def song(i, secs=200):
    return {"id": f"id{i:09d}", "title": f"T{i}", "artist": f"A{i}", "seconds": secs}


class Source:
    def __init__(self, down=False):
        self.down = down

    async def search(self, artist, title):
        if self.down:
            raise OSError("offline")
        return None if title == "?" else song(int(title))

    async def similar(self, video_id):
        return [song(1), song(50), song(51)]


class Page:
    def __init__(self):
        self.got = []

    async def send(self, type_, payload):
        self.got.append((type_, payload.get("title") or payload.get("key") or payload.get("front")))


def run(steps, **kw):
    async def go():
        now = [1000.0]
        m, p = Music(source=Source(**kw), clock=lambda: now[0]), Page()
        await steps(m, p, now)
        if m.owner:
            await m.end(False)
        return m, p
    return asyncio.run(go())


def test_songs_play_in_order_then_similar_ones_without_what_was_skipped():
    async def steps(m, p, now):
        assert "A1 — T1" in await m.find([{"artist": "a", "title": "1"}, {"artist": "a", "title": "?"}])
        await m.command(p, p.send, "start")
        now[0] += 20
        await m.command(p, p.send, "next")
    m, p = run(steps)
    assert p.got[:2] == [("music.play", "T1"), ("music.play", "T50")]
    assert "пропустили: A1 — T1" in m.note()


def test_pause_play_stop():
    async def steps(m, p, now):
        await m.find([{"artist": "a", "title": "1"}])
        await m.command(p, p.send, "start")
        now[0] += 38
        await m.command(p, p.send, "pause")
        now[0] += 500
        assert m.played() == 30 and "на паузі" in m.note()
        await m.command(p, p.send, "play")
        await m.command(p, p.send, "stop")
        assert m.song is None
    m, p = run(steps)
    assert p.got == [("music.play", "T1"), ("music.key", "pause"), ("music.key", "play"), ("music.end", True)]
    assert not m.history    # turning the music off says nothing about the song


def test_a_song_ends_by_itself_and_the_next_begins():
    async def steps(m, p, now):
        m.found = [song(1, secs=0), song(2)]
        await m.command(p, p.send, "start")
        m.queue[0]["seconds"] = 1
        now[0] += 10
        m._arm()
        await asyncio.sleep(1.2)
        assert m.song["title"] == "T2"
    run(steps)


def test_somebody_left_youtube():
    async def steps(m, p, now):
        await m.find([{"artist": "a", "title": "1"}])
        await m.command(p, p.send, "start")
        await m.active(p, False); await m.active(p, True)
        for _ in range(3):
            await m.active(p, False)
        assert m.owner is None
    _, p = run(steps)
    assert p.got[-1] == ("music.end", False)


def test_another_page_cannot_touch_it_and_a_gone_one_ends_it():
    async def steps(m, p, now):
        await m.find([{"artist": "a", "title": "1"}])
        await m.command(p, p.send, "start")
        q = Page()
        await m.command(q, q.send, "stop")
        assert m.song
        await m.page_gone(p)
        assert m.song is None
    run(steps)


def test_offline_is_told_to_claude():
    async def steps(m, p, now):
        assert "unreachable" in await m.find([{"artist": "a", "title": "1"}])
        await m.command(p, p.send, "start")
    _, p = run(steps, down=True)
    assert p.got == [("music.end", True)]


def test_mixes_are_not_songs():
    assert _song({"videoId": "x", "duration": "2:08:23"}) is None
    assert _song({"videoId": "x", "length": "3:20", "artists": [{"name": "Q"}]})["seconds"] == 200


def test_a_page_plays_and_the_ears_wait_for_his_name():
    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app
    token = "test-token-0123456789"

    def until(ws, type_):
        while (m := ws.receive_json())["type"] != type_:
            pass
        return m["payload"]

    def cmd(ws, name):
        ws.send_json({"v": 1, "type": "music.cmd", "payload": {"name": name}})

    app = create_app(Settings(zhuzhyk_token=token, serve_frontend=False))
    with TestClient(app) as c, c.websocket_connect(f"/ws?token={token}") as page, \
            c.websocket_connect(f"/ws/ears?token={token}") as ears:
        app.state.music.found = [song(1), song(2)]
        cmd(page, "start")
        assert until(ears, "ears.music") == {"on": True}
        assert until(page, "music.play")["id"] == song(1)["id"]
        ears.send_json({"v": 1, "type": "mic.event", "payload": {"type": "music.called", "payload": {}}})
        assert until(page, "mic.event")["type"] == "music.called"
        cmd(page, "pause")
        assert until(page, "music.key") == {"key": "pause"}
        cmd(page, "next")
        assert until(page, "music.play")["title"] == "T2"
        cmd(page, "stop")
        assert until(ears, "ears.music") == {"on": False}
        assert until(page, "music.end") == {"front": True}
