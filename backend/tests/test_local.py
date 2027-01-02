from datetime import datetime
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.local import duration, timer_batch
from app.main import create_app
from test_api import AUTH, FakeBrain, TOKEN


def config(tmp_path, **kwargs):
    return Settings(_env_file=None, zhuzhyk_token=TOKEN, serve_frontend=False, weather_lat=0, ntp_servers="",
                    memory_path=str(tmp_path / "people.json"), alarm_file=str(tmp_path / "alarm.json"), **kwargs)


def chat(client, text, session=None):
    response = client.post("/api/chat", headers=AUTH, json={"text": text, "session_id": session})
    assert response.status_code == 200
    return response.json()


def test_kitchen_timers_allow_spoken_numbers_and_only_explicit_units():
    assert timer_batch("постав пасту на вісім хвилин і чай на три") == [
        {"name": "Паста", "seconds": 480}, {"name": "Чай", "seconds": 180}]
    assert duration("одну годину")[0] == 3600
    assert duration("п'ять секунд")[0] == 5
    assert timer_batch("постав таймер на три") == []
    assert timer_batch("постав чай на 2 хв і рис на 0") == []
    assert timer_batch("постав музику на 3 хвилини") is None


def test_local_commands_do_not_call_cloud_or_enter_future_model_history(tmp_path):
    brain = FakeBrain()
    app = create_app(config(tmp_path), brain=brain)
    with TestClient(app) as client:
        app.state.speech.refresh_account = AsyncMock()
        sid = chat(client, "Жужику, постав таймер Пиріг на п’ять хвилин!")["session_id"]
        assert "Пиріг" in chat(client, "Скільки залишилось до таймера пиріг?", sid)["reply"]["text"]
        assert "Скасував" in chat(client, "Скасуй таймер пиріг", sid)["reply"]["text"]
        assert "немає" in chat(client, "Покажи таймери", sid)["reply"]["text"]
        assert not app.state.timers.items
        assert brain.calls == []
        app.state.speech.refresh_account.assert_not_awaited()
        chat(client, "Поясни, чому небо синє", sid)
        assert len(brain.calls) == 1 and brain.calls[0][0] == []


def test_local_only_does_not_instantiate_the_model_or_call_external_services(tmp_path, monkeypatch):
    monkeypatch.setattr("app.main.ClaudeBrain", lambda *a, **k: pytest.fail("unexpected model"))
    app = create_app(config(tmp_path, local_only=True, local_commands=False, elevenlabs_api_key="test"))
    with TestClient(app) as client:
        assert app.state.brain is None and not app.state.speech.enabled
        assert not app.state.ntp.enabled and not app.state.weather.enabled
        assert "локальному" in chat(client, "Відчини гараж")["reply"]["text"]
        assert "Зараз" in chat(client, "Котра година?")["reply"]["text"]
        assert "Сьогодні" in chat(client, "Яка сьогодні дата?")["reply"]["text"]
        assert "не підключено" in chat(client, "Увімкни світло")["reply"]["text"]
        assert client.get("/api/config", headers=AUTH).json()["features"]["local_only"]


def test_alarm_absolute_relative_and_failed_save(tmp_path):
    settings = config(tmp_path, local_only=True)
    app = create_app(settings)
    with TestClient(app) as client:
        now = datetime(2027, 1, 2, 6, 10, 27, tzinfo=settings.zone)
        alarm = app.state.alarm
        alarm.now_ms = lambda: int(now.timestamp() * 1000)
        assert chat(client, "Розбуди мене завтра о сьомій")["reply"]["alarm_time"] == "07:00"
        assert datetime.fromtimestamp(alarm.at / 1000, settings.zone).day == 3
        assert chat(client, "Постав будильник на 07:30")["reply"]["alarm_time"] == "07:30"
        assert datetime.fromtimestamp(alarm.at / 1000, settings.zone).day == 2
        assert chat(client, "Розбуди через десять хвилин")["reply"]["command"] == "set_alarm"
        assert alarm.at == alarm.now_ms() + 600000
        old = alarm.at
        assert chat(client, "Розбуди о 29:00")["reply"]["command"] == "none"
        assert alarm.at == old
        alarm.file.with_suffix(".tmp").mkdir()
        assert chat(client, "Скасуй будильник")["reply"]["command"] == "none"
        assert alarm.at == old


def test_ws_broadcast_and_unsupported_phrase_never_reaches_model(tmp_path):
    app = create_app(config(tmp_path, local_only=True))
    with TestClient(app) as client, client.websocket_connect(f"/ws?token={TOKEN}") as ws:
        assert ws.receive_json()["type"] == "session.ready"
        assert ws.receive_json()["payload"]["at"] is None
        for phrase, event in [("Постав пасту на 8 хв і чай на 3", "timers.update"),
                              ("Розбуди мене о 7:00", "alarm.update"), ("Скасуй будильник", "alarm.update")]:
            ws.send_json({"type": "user.text", "payload": {"text": phrase}})
            assert ws.receive_json()["type"] == "avatar.state"
            assert ws.receive_json()["type"] == event
            assert ws.receive_json()["type"] == "assistant.response"
        assert len(app.state.timers.items) == 2 and app.state.alarm.at is None


def test_lights_require_exact_unique_match_and_only_use_on_off(tmp_path):
    app = create_app(config(tmp_path, local_only=True))
    with TestClient(app) as client:
        house = app.state.house
        house.token = "test"
        house.refresh = AsyncMock()
        house.run = AsyncMock(return_value='{"done":true}')
        house.devices = {
            "light.desk": {"domain": "light", "name": "Стіл", "area": "Кабінет"},
            "light.ceiling": {"domain": "light", "name": "Стеля", "area": "Кабінет"},
            "lock.test": {"domain": "lock", "name": "Вхід", "area": "Коридор"},
        }
        for phrase in ("Вимкни світло", "Увімкни світло в кабінет", "Вимкни світло Вхід",
                       "Не вмикай світло стіл", "Увімкни світло стіл і відчини двері"):
            chat(client, phrase)
        house.run.assert_not_awaited()
        chat(client, "Жужику, увімкни світло Стіл, будь ласка!")
        house.run.assert_awaited_once_with("home_control", {"entity_id": "light.desk", "service": "turn_on"})
        house.devices["light.ceiling"]["area"] = "Кухня"
        chat(client, "Вимкни світло на кухні")
        house.run.assert_awaited_with("home_control", {"entity_id": "light.ceiling", "service": "turn_off"})
        house.error = "unreachable"
        chat(client, "Вимкни світло Стіл")
        assert house.run.await_count == 2


def test_what_the_rules_do_not_fully_understand_goes_to_the_model_untouched(tmp_path):
    brain = FakeBrain()
    app = create_app(config(tmp_path), brain=brain)
    with TestClient(app) as client:
        app.state.speech.refresh_account = AsyncMock()
        house = app.state.house
        house.token = "test"
        house.refresh = AsyncMock()
        house.run = AsyncMock(return_value='{"done":true}')
        house.devices = {
            "light.table": {"domain": "light", "name": "Стіл", "area": "Кухня"},
            "light.ceiling": {"domain": "light", "name": "Стеля", "area": "Кухня"},
            "light.lamp": {"domain": "light", "name": "Торшер", "area": "Вітальня"},
        }
        phrases = ["Вимкни світло", "Вимкни світло на кухні", "Вимкни світло у всьому домі",
                   "Увімкни світло у вітальні тепліше", "Постав чай на три хвилини і вимкни світло",
                   "Постав таймер", "Розбуди мене через пів години"]
        for phrase in phrases:
            chat(client, phrase)
        assert [call[1] for call in brain.calls] == phrases
        house.run.assert_not_awaited()
        assert not app.state.timers.items and app.state.alarm.at is None
        chat(client, "Вимкни світло у вітальні")   # one lamp: still done here
        house.run.assert_awaited_once_with("home_control", {"entity_id": "light.lamp", "service": "turn_off"})
        assert len(brain.calls) == len(phrases)


def test_a_timer_the_rules_cannot_name_goes_to_the_model_instead_of_a_wrong_answer(tmp_path):
    brain = FakeBrain()
    app = create_app(config(tmp_path), brain=brain)
    with TestClient(app) as client:
        app.state.speech.refresh_account = AsyncMock()
        assert "немає" in chat(client, "Скільки лишилося до пирога?")["reply"]["text"]   # nothing runs: a true answer
        chat(client, "Постав таймер Пиріг на 20 хвилин")
        assert brain.calls == []
        phrases = ["Скасуй таймер", "Скільки лишилося до пирога?", "Скасуй таймер пирога",
                   "Постав таймер Пиріг на 5 хвилин"]
        for phrase in phrases:
            chat(client, phrase)
        assert [call[1] for call in brain.calls] == phrases
        assert [t.name for t in app.state.timers.items] == ["Пиріг"]


def test_malformed_batches_and_dst_gaps_never_change_the_schedule(tmp_path):
    settings = config(tmp_path, timezone="Europe/Berlin", local_only=True)
    app = create_app(settings)
    with TestClient(app) as client:
        app.state.alarm.now_ms = lambda: int(datetime(2027, 3, 28, 1, tzinfo=settings.zone).timestamp() * 1000)
        reply = chat(client, "Розбуди мене о 02:30")["reply"]
        assert reply["command"] == "none" and app.state.alarm.at is None
        chat(client, "Постав чай на 10 хв і пасту на 0")
        assert not app.state.timers.items
