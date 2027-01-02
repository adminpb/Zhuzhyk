import asyncio
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
from fastapi.testclient import TestClient

from app.ai.brain import ClaudeBrain
from app.config import Settings
from app.main import create_app
from app.weather import Weather, degrees, intensity, kind_of, morning, morning_rule

from test_api import AUTH, TOKEN, FakeBrain

KYIV = ZoneInfo("Europe/Kyiv")


def _settings(tmp_path=None, **kw):
    kw.setdefault("weather_city", "Ужгород")
    return Settings(zhuzhyk_token=TOKEN, serve_frontend=False, weather_lat=48.6208, weather_lon=22.2879,
                    weather_file=str(tmp_path / "weather.json") if tmp_path else "", **kw)


def _raw(code=61, y_min=2.0, y_max=6.0, y_precip=0.0, t_min=-1.0, t_max=4.0, prob=80, cur_code=53,
         snow_depth=None, today=None):
    today = today or datetime.now(KYIV).date()
    days = [(today + timedelta(days=d)).isoformat() for d in (-1, 0, 1)]
    return {
        "current": {"time": f"{days[1]}T08:00", "interval": 900, "temperature_2m": -2.04,
                    "apparent_temperature": -5.3, "weather_code": cur_code, "precipitation": 0.1, "rain": 0.1,
                    "showers": 0.0, "snowfall": 0.0, "cloud_cover": 95, "wind_speed_10m": 3.26,
                    "wind_gusts_10m": 7.9, "is_day": 1, "snow_depth": snow_depth},
        "daily": {"time": days, "weather_code": [3, code, 0],
                  "temperature_2m_max": [y_max, t_max, 1.0], "temperature_2m_min": [y_min, t_min, -6.0],
                  "precipitation_probability_max": [10, prob, 0], "precipitation_sum": [y_precip, 4.2, 0.0],
                  "snowfall_sum": [0.0, 0.0, 0.0], "wind_gusts_10m_max": [8.0, 10.0, 5.0],
                  "sunrise": [f"{d}T07:52" for d in days], "sunset": [f"{d}T16:19" for d in days]},
    }


def test_wmo_codes_map_to_kinds():
    expect = {0: "clear", 1: "partly", 2: "partly", 3: "cloudy", 45: "fog", 48: "fog", 51: "drizzle", 55: "drizzle",
              56: "sleet", 57: "sleet", 61: "rain", 65: "rain", 66: "sleet", 67: "sleet", 71: "snow", 77: "snow",
              80: "rain", 82: "rain", 85: "snow", 86: "snow", 95: "storm", 99: "storm"}
    assert {c: kind_of(c) for c in expect} == expect
    assert intensity(0) == 0 and intensity(3, 5.0) == 0 and intensity(45) == 0.6
    assert intensity(61) == 0.35 and intensity(63) == 0.65 and intensity(65) == 1.0
    assert intensity(61, 3.0) == 0.75          # light by code, but it really pours


def test_spoken_degrees():
    assert degrees(-3.4) == "мінус 3 градуси"
    assert degrees(1) == "1 градус" and degrees(11) == "11 градусів" and degrees(-21) == "мінус 21 градус"


def _day(**kw):
    d = {"min": 2.0, "max": 8.0, "precip_prob": 10, "precip_sum": 0.0, "snow_sum": 0.0, "code": 3, "gust": 5.0}
    d.update(kw)
    return d


def test_morning_frost_rain_and_ordinary_days():
    y = _day()
    frost = morning("2026-12-17", _day(min=-4.0, max=1.0), y)
    assert frost and "мінус 4" in frost["text"]
    assert morning_rule(_day(code=61, precip_prob=70), y) == "rain"
    assert morning_rule(_day(code=53, precip_prob=70), y) == "drizzle"
    assert morning_rule(_day(code=61, precip_prob=70), _day(precip_sum=5.0)) is None   # rained yesterday too
    assert morning("2026-12-17", _day(min=1.5, max=7.0), y) is None
    assert morning_rule(_day(max=31.0, min=18.0), _day(max=28.0, min=17.0)) == "heat"
    assert morning_rule(_day(max=1.0), _day(max=9.0)) == "drop"
    assert morning_rule(_day(code=95), y) == "storm"
    assert morning_rule(_day(snow_sum=2.0), y) == "snow"
    assert morning_rule(_day(gust=17.0), y) == "wind"


def test_morning_text_is_stable_within_a_day_and_short():
    today, y = _day(min=-4.0, max=1.0), _day()
    first = morning("2026-12-17", today, y)["text"]
    assert all(morning("2026-12-17", today, y)["text"] == first for _ in range(5))
    texts = {morning(f"2026-12-{d:02d}", today, y)["text"] for d in range(1, 29)}
    assert len(texts) > 1                     # but not the same words every frosty morning
    assert all(len(t) <= 110 for t in texts)


def _weather(tmp_path, handler, clock=None):
    w = Weather(_settings(tmp_path), clock=clock)
    w.client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return w


def test_refresh_builds_the_snapshot_and_survives_a_restart(tmp_path):
    now = datetime(2027, 1, 1, 8, tzinfo=KYIV)
    seen = []

    def clock():
        return int(now.timestamp() * 1000)

    def handler(req: httpx.Request):
        seen.append(req.url.params)
        return httpx.Response(200, json=_raw(today=now.date()))

    w = _weather(tmp_path, handler, clock)
    assert asyncio.run(w.refresh()) is True
    p = seen[0]
    assert p["latitude"] == "48.6208" and p["past_days"] == "1" and p["wind_speed_unit"] == "ms"
    assert p["timezone"] == "Europe/Kyiv" and "weather_code" in p["current"]

    snap = w.payload()
    assert set(snap) == {"server_time", "tz", "updated", "city", "place", "current", "today", "sun", "morning"}
    assert snap["place"] == {"city": "Ужгород", "lat": 48.6208, "lon": 22.2879, "tz": "Europe/Kyiv",
                             "source": "config"}                    # coordinates given explicitly: no lookup
    c = snap["current"]
    assert set(c) == {"temp", "feels", "code", "kind", "intensity", "cloud", "wind", "gust", "precip", "is_day", "text",
                      "snow_depth"}
    assert c["snow_depth"] == 0.0 and "snow_depth" in p["current"]          # missing in the answer -> 0
    assert (c["temp"], c["kind"], c["text"], c["cloud"], c["is_day"]) == (-2.0, "drizzle", "мряка", 0.95, True)
    assert c["precip"] == 0.4 and c["intensity"] == 0.65            # 0.1 mm per 15 min = 0.4 mm/h
    assert snap["today"] == {"min": -1.0, "max": 4.0, "precip_prob": 80, "code": 61, "kind": "rain",
                             "text": "невеликий дощ"}
    rise = datetime.fromtimestamp(snap["sun"]["rise"] / 1000, KYIV)
    assert (rise.date(), rise.hour, rise.minute) == (now.date(), 7, 52)
    assert snap["morning"]["date"] == now.date().isoformat()
    assert "парасольк" in snap["morning"]["text"].casefold()

    again = Weather(_settings(tmp_path), clock=clock)     # a restart: the saved answer comes back at once
    assert again.payload()["current"] == c
    assert again.payload()["morning"] == snap["morning"]


def test_failed_fetch_keeps_no_data_and_never_raises(tmp_path):
    w = _weather(tmp_path, lambda req: httpx.Response(500))
    assert asyncio.run(w.refresh()) is False
    assert w.payload() is None and w.context_line() == ""
    off = Weather(Settings(zhuzhyk_token=TOKEN, weather_lat=0))
    assert off.enabled is False and asyncio.run(off.refresh()) is False


def test_context_line_is_short_and_has_the_numbers():
    w = Weather(_settings())
    w.ingest(_raw(), int(datetime.now().timestamp() * 1000))
    line = w.context_line()
    assert line.startswith("Погода вдома (Ужгород) зараз: −2°, відчувається як −5°, мряка, вітер 3 м/с.")
    assert "Сьогодні від −1° до 4°, невеликий дощ, ймовірність опадів 80%." in line
    assert "Завтра від −6° до 1°, ясно." in line and "Схід 07:52, захід 16:19." in line
    assert len(line) < 260 and "сніговий покрив" not in line
    w.ingest(_raw(snow_depth=0.137), int(datetime.now().timestamp() * 1000))
    assert w.snapshot["current"]["snow_depth"] == 0.14
    assert "вітер 3 м/с, сніговий покрив 14 см." in w.context_line()
    w.ingest(_raw(snow_depth=0.01), int(datetime.now().timestamp() * 1000))
    assert "сніговий покрив" not in w.context_line()          # a dusting is not snow cover


def test_brain_puts_the_weather_into_the_context_note():
    s = Settings(zhuzhyk_token=TOKEN, weather_city="Ужгород")
    note = ClaudeBrain(s, client=object(), weather=lambda: "Погода вдома (Ужгород) зараз: 5°.")._now_note()
    assert "Місто дому: Ужгород. Погода вдома (Ужгород) зараз: 5°." in note
    assert "невідоме" in ClaudeBrain(s, client=object(), weather=lambda: "")._now_note()


def test_weather_endpoint_and_websocket():
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), brain=FakeBrain())
    with TestClient(app) as c:
        assert c.get("/api/weather").status_code == 401
        r = c.get("/api/weather", headers=AUTH)
        assert r.status_code == 503 and r.json() == {"detail": "no weather"}
        with c.websocket_connect(f"/ws?token={TOKEN}") as ws:          # no data: no weather.update
            ready = ws.receive_json()
            assert ready["type"] == "session.ready" and ready["payload"]["tz"] == "Europe/Kyiv"
            assert ready["payload"]["default_language"] == "uk"
            assert ws.receive_json()["type"] == "alarm.update"
            ws.send_json({"type": "ping", "id": "p"})
            assert ws.receive_json()["type"] == "pong"

        app.state.weather.ingest(_raw(), int(datetime.now().timestamp() * 1000))
        body = c.get("/api/weather", headers=AUTH).json()
        assert body["city"] == "Київ" and body["current"]["kind"] == "drizzle" and body["server_time"] > 0
        assert body["tz"] == "Europe/Kyiv"                                  # the TV keeps the home's zone
        with c.websocket_connect(f"/ws?token={TOKEN}") as ws:
            assert ws.receive_json()["type"] == "session.ready"
            upd = ws.receive_json()
            assert upd["type"] == "weather.update" and upd["v"] == 1
            assert upd["payload"]["today"]["kind"] == "rain"
            assert ws.receive_json()["type"] == "alarm.update"
            assert len(app.state.sockets) == 1
