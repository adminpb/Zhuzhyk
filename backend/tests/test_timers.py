import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.timers import GRACE_MS, Timers
from test_api import TOKEN

START = {"action": "start", "items": [{"name": "Паста", "seconds": 480}, {"name": "Чай", "seconds": 180}]}


def test_batch_is_atomic_and_counters_survive_restart(tmp_path):
    now = 1_800_000_000_000
    path = tmp_path / "timers.json"
    notify = AsyncMock()
    timers = Timers(path, lambda: now, notify)
    started = json.loads(asyncio.run(timers.run(START)))
    assert started["active"] == [{"name": "Чай", "seconds_left": 180}, {"name": "Паста", "seconds_left": 480}]
    notify.assert_awaited_once_with(timers.payload())
    for bad in [0, -1, 86401, True, "2", 3.5, None]:
        result = asyncio.run(timers.run({"action": "start", "items": [
            {"name": "Перша", "seconds": 30}, {"name": "Друга", "seconds": bad}]}))
        assert result.startswith("No changes")
    assert asyncio.run(timers.run(START)).startswith("No changes")
    assert notify.await_count == 1
    now += 65_123
    again = Timers(path, lambda: now, notify)
    left = json.loads(asyncio.run(again.run({"action": "list"})))
    assert left["active"] == [{"name": "Чай", "seconds_left": 115}, {"name": "Паста", "seconds_left": 415}]
    asyncio.run(again.run({"action": "cancel", "items": [{"name": " чай "}]}))
    assert [t.name for t in again.items] == ["Паста"]


def test_acknowledgement_cannot_remove_another_timer(tmp_path):
    now = 100_000
    timers = Timers(tmp_path / "timers.json", lambda: now, AsyncMock())
    asyncio.run(timers.run(START))
    tea, pasta = timers.items
    now = tea.at - 1
    asyncio.run(timers.done([tea.id]))
    assert timers.items == [tea, pasta]
    now = tea.at
    asyncio.run(timers.run({"action": "start", "items": [{"name": "Чай", "seconds": 10}]}))
    asyncio.run(timers.done([tea.id]))
    assert len(timers.items) == 2 and timers.items[0].id != tea.id
    now = pasta.at + GRACE_MS + 1
    assert timers.payload()["items"] == []


def test_write_failure_keeps_old_timers(tmp_path):
    path = tmp_path / "timers.json"
    timers = Timers(path, lambda: 0, AsyncMock())
    asyncio.run(timers.run(START))
    path.with_suffix(".tmp").mkdir()
    result = asyncio.run(timers.run({"action": "cancel", "items": [{"name": "Чай"}]}))
    assert result.startswith("No changes") and len(timers.items) == 2


def test_corrupt_timers_cannot_be_overwritten_or_logged(tmp_path, caplog):
    path = tmp_path / "timers.json"
    path.write_text('[{"name":"private"}]', encoding="utf-8")
    timers = Timers(path, lambda: 0, AsyncMock())
    assert "unavailable" in asyncio.run(timers.run(START))
    assert "private" in path.read_text(encoding="utf-8") and "private" not in caplog.text


def test_chat_tool_broadcasts_and_reconnect_restores_timers(monkeypatch, tmp_path):
    from app.ai.brain import ClaudeBrain
    calls = []

    async def create(self, params):
        calls.append(params)
        if len(calls) == 1:
            block = SimpleNamespace(type="tool_use", name="manage_timers", id="t", input=START)
            return SimpleNamespace(stop_reason="tool_use", content=[block])
        block = SimpleNamespace(type="text", text='{"text":"Готово!"}')
        return SimpleNamespace(stop_reason="end_turn", content=[block], model="test",
                               usage=SimpleNamespace(input_tokens=1, output_tokens=1))

    monkeypatch.setattr(ClaudeBrain, "_create", create)
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False, alarm_file=str(tmp_path / "alarm.json"),
                              local_commands=False))  # exercise the model tool path
    with TestClient(app) as client, client.websocket_connect(f"/ws?token={TOKEN}") as tv:
        assert tv.receive_json()["payload"]["timers"]["items"] == []
        assert tv.receive_json()["type"] == "alarm.update"
        tv.send_json({"type": "user.text", "payload": {"text": "Постав пасту на 8 хвилин і чай на 3"}})
        assert tv.receive_json()["type"] == "avatar.state"
        update = tv.receive_json()
        assert update["type"] == "timers.update"
        tea, pasta = update["payload"]["items"]
        assert pasta["at"] - tea["at"] == 300_000
        assert tv.receive_json()["payload"]["text"] == "Готово!"
        assert any(tool["name"] == "manage_timers" for tool in calls[0]["tools"])
        assert app.state.alarm.at is None
        with client.websocket_connect(f"/ws?token={TOKEN}") as pc:
            assert pc.receive_json()["payload"]["timers"]["items"] == [tea, pasta]
            assert pc.receive_json()["type"] == "alarm.update"
            app.state.timers.now_ms = lambda: tea["at"]
            pc.send_json({"type": "timers.done", "payload": {"ids": [tea["id"]]}})
            assert pc.receive_json()["payload"]["items"] == [pasta]
            assert tv.receive_json()["payload"]["items"] == [pasta]
