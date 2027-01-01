import asyncio
import json
import time
from zoneinfo import ZoneInfo

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.house import House
from app.household import Household
from app.main import create_app
from app.voice import Utterance, Voice, WhoSpeaks
from test_api import FakeBrain, TOKEN


def speaker(name):
    return WhoSpeaks(has_voice=True, name=name, matched_name=name, known=["Аня", "Оля"])


def test_only_a_fresh_direct_voice_match_can_open_a_note_once(monkeypatch):
    from unittest.mock import AsyncMock

    voice = Voice("", "")
    monkeypatch.setattr(voice, "known_voices", AsyncMock(return_value=["Оля"]))
    voice._remember("old", Utterance("Оля", 0.9, time.time() - 61))
    voice._remember("ok", Utterance("Оля", 0.9, time.time()))
    assert asyncio.run(voice.who("old")).matched_name is None
    assert asyncio.run(voice.who("ok")).matched_name == "Оля"
    assert asyncio.run(voice.who("ok")).matched_name is None


def test_shared_shopping_and_locations_are_persistent_and_voice_gated(tmp_path):
    path = tmp_path / "household.json"
    h = Household(path, ZoneInfo("Europe/Kyiv"))
    assert json.loads(h.run({"action": "add", "items": ["Чай", "чай", "мед"]}, None))["shopping"] == ["Чай", "мед"]
    h.run({"action": "remove", "items": ["МЕД"]}, None)
    assert h.run({"action": "add", "items": ["яблука", ""]}, None).startswith("No changes")
    query = {"action": "find", "object": "ключі"}
    put = {"action": "put", "object": "Ключі", "location": "у синій коробці"}
    assert h.run(put, None).startswith("No changes")
    h.run(put, speaker("Оля"))
    h = Household(path, ZoneInfo("Europe/Kyiv"))
    assert json.loads(h.run({"action": "list"}, None)) == {"shopping": ["Чай"]}
    assert "синій" not in h.run(query, WhoSpeaks(has_voice=True, name="Оля"))
    place = json.loads(h.run(query, speaker("Аня")))["location"]
    assert place["where"] == "у синій коробці" and place["by"] == "Оля" and place["when"]
    h.run({"action": "forget", "object": "ключі"}, speaker("Оля"))
    assert json.loads(h.run(query, speaker("Аня")))["location"] is None


def test_message_only_reaches_matching_voice_once_and_stays_out_of_shared_history(tmp_path):
    brain = FakeBrain()
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False,
                              memory_path=str(tmp_path / "people.json")), brain=brain)
    with TestClient(app) as client, client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        assert ws.receive_json()["type"] == "session.ready"
        assert ws.receive_json()["type"] == "alarm.update"
        book = app.state.household
        message = {"action": "leave", "recipient": "Оля", "message": "Забери пакунок"}
        assert book.run(message, None).startswith("No changes")
        assert book.run({**message, "recipient": "інша"}, speaker("Аня")).startswith("No changes")
        book.run(message, speaker("Аня"))
        book.run(message, speaker("Аня"))
        assert len(book.book.notes) == 1
        assert not book.take_message("Аня")

        class Voices:
            enabled = True

            async def who(self, uid):
                return speaker("Оля") if uid == "match" else WhoSpeaks(has_voice=True, name="Оля")

            def utterance(self, uid):
                return None

            async def close(self):
                pass

        app.state.voice = Voices()
        for uid in ("uncertain", "match", "again"):
            ws.send_json({"type": "user.text", "payload": {"text": "Привіт", "utterance_id": uid}})
            assert ws.receive_json()["type"] == "avatar.state"
            text = ws.receive_json()["payload"]["text"]
            assert ("Забери пакунок" in text) == (uid == "match")
        assert "Забери пакунок" not in str(brain.calls)
        assert "Забери пакунок" not in (tmp_path / "people.json").read_text(encoding="utf-8")
        assert not Household(tmp_path / "household.json", ZoneInfo("UTC")).book.notes


def test_corrupt_household_file_is_preserved(tmp_path):
    path = tmp_path / "household.json"
    path.write_text("broken", encoding="utf-8")
    book = Household(path, ZoneInfo("UTC"))
    assert "unavailable" in book.run({"action": "add", "items": ["хліб"]}, None)
    assert path.read_text(encoding="utf-8") == "broken"


def test_departure_and_one_shot_reminder_only_read_visible_devices():
    states = {"light.desk": "on", "binary_sensor.wash": "on", "light.private": "on",
              "lock.door": "locked", "binary_sensor.window": "unavailable"}
    requests = []

    def handler(req):
        requests.append((req.method, req.url.path))
        return httpx.Response(200, json=[{"entity_id": k, "state": v} for k, v in states.items()])

    h = House(Settings(zhuzhyk_token=TOKEN, ha_token="test"), httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    for eid in states:
        if eid != "light.private":
            h.devices[eid] = {"name": eid, "area": "", "domain": eid.split(".")[0],
                              "device_class": "window" if eid.endswith(".window") else ""}
    result = json.loads(asyncio.run(h.run("home_status", {"entity_ids": ["departure"]})))
    assert result["checked"] == 2 and result["total"] == 1 and result["attention"][0]["device"] == "light.desk"
    assert result["unavailable"] == ["binary_sensor.window"] and "private" not in str(result)
    args = {"entity_ids": ["binary_sensor.wash"], "notify_when": "off", "announcement": "Прання завершено"}
    assert "Watching" in asyncio.run(h.run("home_status", args))
    assert not asyncio.run(h.check_watches())
    states["binary_sensor.wash"] = "off"
    assert asyncio.run(h.check_watches()) == ["Прання завершено"]
    assert not asyncio.run(h.check_watches())
    assert "No watch" in asyncio.run(h.run("home_status", args))
    assert set(requests) == {("GET", "/api/states")}


def test_primary_alerts_prefer_tv_and_return_to_visible_browser():
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), brain=FakeBrain())

    def greeting(ws):
        assert ws.receive_json()["type"] == "session.ready"
        assert ws.receive_json()["type"] == "alarm.update"

    def active(ws):
        event = ws.receive_json()
        assert event["type"] == "output.primary"
        return event["payload"]["active"]

    with TestClient(app) as client, client.websocket_connect(f"/ws?token={TOKEN}&client=browser") as pc:
        greeting(pc)
        assert active(pc)
        with client.websocket_connect(f"/ws?token={TOKEN}&client=tv") as tv:
            greeting(tv)
            assert not active(pc) and active(tv)
        assert active(pc)
        pc.send_json({"type": "client.visibility", "payload": {"hidden": True}})
        assert not active(pc)
        pc.send_json({"type": "client.visibility", "payload": {"hidden": False}})
        assert active(pc)
