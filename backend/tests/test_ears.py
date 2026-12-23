import asyncio
import base64
import json

from fastapi.testclient import TestClient

from app.ears import Ears

from app.config import Settings
from app.main import create_app
from app.tts import frame

TOKEN = "test-token-0123456789"


def _app():
    return create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False))


def _until(ws, type_):
    while True:
        m = ws.receive_json()
        if m["type"] == type_:
            return m


def test_page_listens_through_the_pc_mic_and_gets_its_events():
    with TestClient(_app()) as c, c.websocket_connect(f"/ws?token={TOKEN}") as page:
        _until(page, "alarm.update")   # the end of the greeting: no mic.status while there is no PC mic
        with c.websocket_connect(f"/ws/ears?token={TOKEN}") as ears:
            assert _until(page, "mic.status")["payload"] == {"pc": True}
            page.send_json({"v": 1, "type": "mic.listen", "payload": {"mode": "follow", "lang": "uk"}})
            assert ears.receive_json() == {"v": 1, "type": "ears.listen", "id": None,
                                           "payload": {"mode": "follow", "lang": "uk"}}
            ev = {"type": "stt.result", "payload": {"text": "привіт", "utterance_id": "u1", "speaker": {"name": None}}}
            ears.send_json({"v": 1, "type": "mic.event", "payload": ev})
            assert _until(page, "mic.event")["payload"] == ev
            page.send_json({"v": 1, "type": "mic.handsfree_off", "payload": {}})
            assert ears.receive_json()["type"] == "ears.handsfree_off"


class FakeSock:
    def __init__(self):
        self.sent = []

    async def send_text(self, text):
        self.sent.append(json.loads(text))


def test_ears_going_away_fails_the_waiting_page():
    """The page hears it as a failed mic (and listens with the TV's own from then on)."""
    async def go():
        ears, prog, page = Ears(), FakeSock(), FakeSock()
        await ears.attach(prog)
        await ears.from_page(page, "mic.listen", {"mode": "push"})
        assert await ears.detach(prog) and not ears.connected
        return [(m["payload"]["type"], m["payload"]["payload"].get("code")) for m in page.sent]
    assert asyncio.run(go()) == [("stt.error", -503), ("stt.end", None)]


def test_listen_without_the_pc_mic_fails_at_once():
    with TestClient(_app()) as c, c.websocket_connect(f"/ws?token={TOKEN}") as page:
        page.send_json({"v": 1, "type": "mic.listen", "payload": {"mode": "push"}})
        assert _until(page, "mic.event")["payload"]["type"] == "stt.error"


def test_ears_need_the_token():
    with TestClient(_app()) as c:
        try:
            with c.websocket_connect("/ws/ears?token=wrong") as ears:
                ears.receive_json()
            raise AssertionError("connected without a token")
        except Exception as e:  # noqa: BLE001
            assert "4401" in repr(e) or "WebSocketDisconnect" in type(e).__name__


def test_ears_get_a_copy_of_his_voice_and_the_tv_the_original():
    async def go():
        ears, prog = Ears(), FakeSock()
        await ears.attach(prog)
        data = frame(b"F", b'{"rate": 24000}') + frame(b"T", b"{}") + frame(b"A", b"\x01\x02" * 60_000) + frame(b"Z")

        async def voice():
            for i in range(0, len(data), 7001):   # frames cut anywhere
                yield data[i:i + 7001]
        out = b"".join([c async for c in ears.copy_voice(voice())])
        await asyncio.sleep(0.05)
        return data, out, prog.sent
    data, out, sent = asyncio.run(go())
    assert out == data
    assert [m["type"] for m in sent] == ["ears.ref"] * 3 and sent[0]["payload"] == {"rate": 24000}
    assert b"".join(base64.b64decode(m["payload"]["pcm"]) for m in sent[1:]) == b"\x01\x02" * 60_000


def test_who_interrupts_him_talks_to_the_page_that_speaks():
    async def go():
        ears, prog, page = Ears(), FakeSock(), FakeSock()
        await ears.attach(prog)
        await ears.from_page(page, "mic.speaking", {"strict": True})
        await ears.from_ears({"type": "stt.barge", "payload": {}})
        return prog.sent[0], page.sent[0]
    to_ears, to_page = asyncio.run(go())
    assert to_ears["type"] == "ears.speaking" and to_ears["payload"] == {"strict": True}
    assert to_page["type"] == "mic.event" and to_page["payload"]["type"] == "stt.barge"
