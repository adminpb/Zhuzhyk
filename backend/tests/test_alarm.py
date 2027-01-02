from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.ai.brain import ClaudeBrain
from app.alarm import EXPIRE_MS, Alarm, next_occurrence
from app.config import Settings
from app.contract import AssistantReply, Command, normalize_hhmm, reply_json_schema
from app.main import create_app

from test_api import AUTH, TOKEN, FakeBrain

KYIV = ZoneInfo("Europe/Kyiv")


def _ms(y, mo, d, h, mi, s=0):
    return int(datetime(y, mo, d, h, mi, s, tzinfo=KYIV).timestamp() * 1000)


class Clock:
    def __init__(self, ms):
        self.ms = ms

    def __call__(self):
        return self.ms


def _alarm(now_ms, tmp_path=None):
    s = Settings(zhuzhyk_token=TOKEN, alarm_file=str(tmp_path / "alarm.json") if tmp_path else "")
    return Alarm(s, clock=Clock(now_ms))


# ---- pure logic

def test_next_occurrence_today_tomorrow_and_across_midnight():
    assert next_occurrence("07:00", _ms(2026, 12, 17, 6, 0), KYIV) == _ms(2026, 12, 17, 7, 0)     # still ahead
    assert next_occurrence("07:00", _ms(2026, 12, 17, 8, 0), KYIV) == _ms(2026, 12, 18, 7, 0)     # passed
    assert next_occurrence("07:00", _ms(2026, 12, 17, 7, 0), KYIV) == _ms(2026, 12, 18, 7, 0)     # strictly future
    assert next_occurrence("00:10", _ms(2026, 12, 17, 23, 50), KYIV) == _ms(2026, 12, 18, 0, 10)
    assert next_occurrence("23:55", _ms(2026, 12, 31, 23, 50), KYIV) == _ms(2026, 12, 31, 23, 55)
    assert next_occurrence("7:05", _ms(2026, 12, 31, 23, 50), KYIV) == _ms(2027, 1, 1, 7, 5)


def test_next_occurrence_is_kyiv_local_time_also_over_the_dst_switch():
    at = next_occurrence("07:00", _ms(2026, 12, 17, 6, 0), KYIV)
    assert datetime.fromtimestamp(at / 1000, ZoneInfo("UTC")).hour == 5          # winter: UTC+2
    at = next_occurrence("07:00", _ms(2027, 3, 27, 22, 0), KYIV)                  # clocks go forward that night
    assert datetime.fromtimestamp(at / 1000, ZoneInfo("UTC")).hour == 4          # summer: UTC+3
    assert datetime.fromtimestamp(at / 1000, KYIV).strftime("%d %H:%M") == "28 07:00"


def test_time_normalisation():
    ok = {"7:00": "07:00", "07:00": "07:00", " 6:30 ": "06:30", "7.15": "07:15", "07:00:00": "07:00",
          "23:59": "23:59", "0:05": "00:05"}
    assert {k: normalize_hhmm(k) for k in ok} == ok
    for bad in ("24:00", "7", "7:5", "сьома", "", None, "12:60", "07:00 pm", "-1:00"):
        assert normalize_hhmm(bad) == "", bad
    r = AssistantReply(text="Добре!", command="set_alarm", alarm_time="7:00", alarm_message="  Вовчику,\n  вставай! ")
    assert (r.command, r.alarm_time, r.alarm_message) == (Command.set_alarm, "07:00", "Вовчику, вставай!")
    assert AssistantReply(text="ok", alarm_time="о сьомій").alarm_time == ""
    long = AssistantReply(text="ok", alarm_message="слово " * 60).alarm_message
    assert 0 < len(long) <= 140 and not long.endswith(" ")
    schema = reply_json_schema()
    assert {"alarm_time", "alarm_message"} <= set(schema["required"]) and "set_alarm" in schema["properties"]["command"]["enum"]


def test_set_payload_context_line_and_expiry(tmp_path):
    a = _alarm(_ms(2026, 12, 17, 22, 0), tmp_path)
    assert a.context_line() == "" and a.payload()["at"] is None and a.payload()["time"] == ""
    p = a.set("7:00", "Вовчику, доброго ранку! Час вставати, соню!", "Вовчик")
    assert p["at"] == _ms(2026, 12, 18, 7, 0) and p["time"] == "07:00" and p["who"] == "Вовчик"
    assert p["server_time"] == _ms(2026, 12, 17, 22, 0) and p["message"].startswith("Вовчику")
    assert a.context_line() == "Будильник: стоїть на 07:00 (завтра)."
    a.now_ms.ms = _ms(2026, 12, 18, 1, 0)
    assert a.context_line() == "Будильник: стоїть на 07:00 (сьогодні)."

    again = Alarm(Settings(zhuzhyk_token=TOKEN, alarm_file=str(tmp_path / "alarm.json")), clock=a.now_ms)
    assert again.payload()["at"] == p["at"] and again.message == p["message"]        # survives a restart

    a.now_ms.ms = p["at"] + 30 * 60 * 1000                    # ringing: kept a while for the TV
    assert "час уже настав" in a.context_line() and a.payload()["at"] == p["at"]
    a.now_ms.ms = p["at"] + EXPIRE_MS + 1                     # long past: gone, also from the file
    assert a.payload()["at"] is None and a.context_line() == ""
    assert Alarm(Settings(zhuzhyk_token=TOKEN, alarm_file=str(tmp_path / "alarm.json")),
                 clock=a.now_ms).payload()["at"] is None


def test_new_alarm_replaces_old_cancel_done_and_default_message():
    a = _alarm(_ms(2026, 12, 17, 14, 0))
    a.set("16:00", "", "")
    assert a.message and "Час вставати" in a.message           # never silent
    a.set("06:45", "Олю, прокидайся!", "Оля")
    assert a.time == "06:45" and a.who == "Оля"
    assert a.done(123) is False and a.at is not None           # another alarm: not cleared
    assert a.done(str(a.at)) is True and a.at is None
    a.set("07:00")
    assert a.cancel() is True and a.cancel() is False
    with pytest.raises(ValueError):
        a.set("сьома")


def test_brain_note_has_the_alarm_and_the_ntp_time():
    s = Settings(zhuzhyk_token=TOKEN)
    note = ClaudeBrain(s, client=object(), alarm=lambda: "Будильник: стоїть на 07:00 (завтра).",
                       clock=lambda: _ms(2026, 12, 17, 6, 42))._now_note()
    assert "четвер, 17.12.2026, 06:42" in note and "Будильник: стоїть на 07:00 (завтра)." in note
    assert "Будильник" not in ClaudeBrain(s, client=object(), alarm=lambda: "")._now_note()


# ---- through the server

class AlarmBrain(FakeBrain):
    def __init__(self):
        super().__init__()
        self.next = {}

    async def reply(self, history, user_text, language, who=None, situation=""):
        self.calls.append((list(history), user_text, language))
        return AssistantReply(text="Добре, розбуджу о сьомій ранку!", language="uk", emotion="happy", **self.next)


@pytest.fixture
def alarm_app():
    brain = AlarmBrain()
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False, local_commands=False), brain=brain)
    with TestClient(app) as c:
        yield app, c, brain


def _connect(c):
    ws = c.websocket_connect(f"/ws?token={TOKEN}")
    w = ws.__enter__()
    assert w.receive_json()["type"] == "session.ready"
    first = w.receive_json()
    assert first["type"] == "alarm.update" and first["payload"]["at"] is None
    return ws, w


def test_set_alarm_reply_is_stored_and_broadcast(alarm_app):
    app, c, brain = alarm_app
    brain.next = {"command": "set_alarm", "alarm_time": "7:00", "alarm_message": "Вовчику, доброго ранку!"}
    ctx_a, tv = _connect(c)
    ctx_b, other = _connect(c)
    try:
        tv.send_json({"type": "user.text", "id": "m1", "payload": {"text": "Розбуди мене о сьомій"}})
        assert tv.receive_json()["type"] == "avatar.state"
        upd = tv.receive_json()
        assert upd["type"] == "alarm.update" and upd["v"] == 1 and upd["id"] is None
        p = upd["payload"]
        assert p["time"] == "07:00" and p["message"] == "Вовчику, доброго ранку!" and p["at"] > p["server_time"]
        assert datetime.fromtimestamp(p["at"] / 1000, KYIV).strftime("%H:%M") == "07:00"
        resp = tv.receive_json()
        assert resp["type"] == "assistant.response" and resp["payload"]["command"] == "set_alarm"
        assert resp["payload"]["alarm_time"] == "07:00"
        assert other.receive_json() == upd                     # every TV hears it
    finally:
        ctx_a.__exit__(None, None, None)
        ctx_b.__exit__(None, None, None)
    assert app.state.alarm.time == "07:00"
    assert c.get("/api/alarm", headers=AUTH).json()["time"] == "07:00"

    brain.next = {"command": "cancel_alarm"}
    r = c.post("/api/chat", json={"text": "Скасуй будильник"}, headers=AUTH).json()
    assert r["reply"]["command"] == "cancel_alarm" and app.state.alarm.at is None


def test_set_alarm_without_a_valid_time_is_downgraded(alarm_app):
    app, c, brain = alarm_app
    brain.next = {"command": "set_alarm", "alarm_time": "колись"}
    r = c.post("/api/chat", json={"text": "Розбуди мене пізніше"}, headers=AUTH).json()
    assert r["reply"]["command"] == "none" and r["reply"]["text"]
    assert app.state.alarm.at is None


def test_alarm_rest_endpoints(alarm_app):
    app, c, _ = alarm_app
    assert c.get("/api/alarm").status_code == 401
    assert c.post("/api/alarm", json={"time": "07:00"}).status_code == 401
    assert c.delete("/api/alarm").status_code == 401
    assert c.get("/api/time").status_code == 401
    assert c.get("/api/alarm", headers=AUTH).json()["at"] is None
    assert c.post("/api/alarm", json={"time": "сьома"}, headers=AUTH).status_code == 422
    ctx, tv = _connect(c)
    try:
        body = c.post("/api/alarm", json={"time": "6:30", "message": "Підйом!"}, headers=AUTH).json()
        assert body["time"] == "06:30" and body["message"] == "Підйом!" and body["at"]
        assert tv.receive_json()["payload"]["time"] == "06:30"
        assert c.delete("/api/alarm", headers=AUTH).json()["at"] is None
        assert tv.receive_json()["payload"]["at"] is None
    finally:
        ctx.__exit__(None, None, None)
    t = c.get("/api/time", headers=AUTH).json()
    assert t["server_time"] > 0 and t["ntp"] == {"synced": False, "offset_ms": 0.0, "server": "", "checked": 0}


def test_alarm_done_from_the_tv_clears_it(alarm_app):
    app, c, _ = alarm_app
    at = c.post("/api/alarm", json={"time": "07:00"}, headers=AUTH).json()["at"]
    ctx, tv = _connect_with_alarm(c)
    try:
        tv.send_json({"type": "alarm.done", "id": "d0", "payload": {"at": at - 1}})   # stale: just a resync
        resync = tv.receive_json()
        assert resync["type"] == "alarm.update" and resync["payload"]["at"] == at and resync["id"] == "d0"
        tv.send_json({"type": "alarm.done", "payload": {"at": at}})
        cleared = tv.receive_json()
        assert cleared["type"] == "alarm.update" and cleared["payload"]["at"] is None
    finally:
        ctx.__exit__(None, None, None)
    assert app.state.alarm.at is None


def test_snooze_uses_elapsed_minutes_and_survives_restart(tmp_path):
    alarm = _alarm(_ms(2026, 12, 31, 23, 58), tmp_path)
    at = alarm.set("23:59", "Вставай!", "Оля")["at"]
    assert not alarm.snooze(at, 5)
    alarm.now_ms.ms = at + 17_000
    for invalid in [0, -1, True, 1.5, "5", 61]:
        assert not alarm.snooze(at, invalid)
    assert alarm.snooze(at, 5)
    assert not alarm.snooze(at, 5) and not alarm.done(at)
    saved = _alarm(alarm.now_ms.ms, tmp_path)
    assert saved.time == "00:04" and saved.who == "Оля"
    assert saved.at == _ms(2027, 1, 1, 0, 4, 17)


def test_unsaved_snooze_keeps_original_alarm_ringing(tmp_path):
    alarm = _alarm(_ms(2026, 12, 31, 6, 58), tmp_path)
    at = alarm.set("07:00")["at"]
    alarm.now_ms.ms = at
    previous = alarm.payload()
    alarm.file.with_suffix(".tmp").mkdir()
    assert not alarm.snooze(at, 5)
    assert alarm.payload() == previous


def test_snooze_broadcasts_and_stale_request_only_resyncs_sender(alarm_app):
    app, client, _ = alarm_app
    a = app.state.alarm
    a.now_ms = Clock(_ms(2026, 12, 17, 6, 59))
    at = a.set("07:00")["at"]
    a.now_ms.ms = at
    with client.websocket_connect(f"/ws?token={TOKEN}") as tv, client.websocket_connect(f"/ws?token={TOKEN}") as pc:
        for ws in (tv, pc):
            assert ws.receive_json()["type"] == "session.ready"
            assert ws.receive_json()["payload"]["at"] == at
        request = {"type": "alarm.snooze", "id": "s1", "payload": {"at": at, "minutes": 5}}
        tv.send_json(request)
        changed = tv.receive_json()
        assert changed == pc.receive_json()
        assert changed["type"] == "alarm.update" and changed["payload"]["at"] == at + 300_000
        pc.send_json(request)
        assert pc.receive_json() == {**changed, "id": "s1"}
        tv.send_json({"type": "ping"})
        assert tv.receive_json()["type"] == "pong"


def _connect_with_alarm(c):
    ws = c.websocket_connect(f"/ws?token={TOKEN}")
    w = ws.__enter__()
    assert w.receive_json()["type"] == "session.ready"
    assert w.receive_json()["payload"]["at"]                   # the alarm that is already set comes on connect
    return ws, w
