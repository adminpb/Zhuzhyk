import asyncio
import json

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.house import House
from app.main import create_app

from test_api import AUTH, TOKEN, FakeBrain

STATES = [
    {"entity_id": "light.kitchen", "state": "off", "attributes": {"friendly_name": "Світло кухня", "brightness": 0}},
    {"entity_id": "sensor.bedroom_t", "state": "21.5",
     "attributes": {"friendly_name": "Температура спальня", "unit_of_measurement": "°C", "secret": "x"}},
    {"entity_id": "cover.garage", "state": "closed", "attributes": {"friendly_name": "Гараж", "device_class": "garage"}},
    {"entity_id": "cover.blinds", "state": "closed", "attributes": {"friendly_name": "Штори", "device_class": "blind"}},
    {"entity_id": "lock.front", "state": "locked", "attributes": {"friendly_name": "Замок"}},
    {"entity_id": "vacuum.s8", "state": "docked", "attributes": {"friendly_name": "Пилосос S8"}},
]
MAPS = {"service_response": {"vacuum.s8": {"maps": [
    {"flag": 0, "name": "", "rooms": {"16": "Коридор", "17": "Кухня", "19": "Вітальня"}},
    {"flag": 1, "name": "Балкон", "rooms": {}}]}}}


def _house(calls: list) -> House:
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.headers["authorization"] == "Bearer tok"
        if req.url.path == "/api/states":
            return httpx.Response(200, json=STATES)
        if req.url.path == "/api/services/roborock/get_maps":
            return httpx.Response(200, json=MAPS)
        calls.append((req.url.path, json.loads(req.content)))
        eid = json.loads(req.content)["entity_id"]
        return httpx.Response(200, json=[{"entity_id": eid, "state": "on"}])

    h = House(Settings(zhuzhyk_token=TOKEN, ha_url="http://ha:8123/", ha_token="tok",
                       ha_room_aliases="Приймальня=Вітальня, зала=Нема"),
              client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))

    async def ws(*commands):
        return [[{"entity_id": "light.kitchen", "area_id": None, "device_id": "d1"},
                 {"entity_id": "sensor.bedroom_t", "area_id": "bedroom", "device_id": None}],
                [{"id": "d1", "area_id": "kitchen"}],
                [{"area_id": "kitchen", "name": "Кухня"}, {"area_id": "bedroom", "name": "Спальня"}]]
    h._ws = ws
    return h


def test_sees_every_entity_with_its_room():
    h = _house([])
    asyncio.run(h.refresh(force=True))
    assert set(h.devices) == {s["entity_id"] for s in STATES}
    assert h.devices["light.kitchen"]["area"] == "Кухня"          # the room comes from its device
    assert h.devices["sensor.bedroom_t"]["area"] == "Спальня"     # or from the entity itself
    cat = h.catalog()
    assert "Кухня: Світло кухня (light.kitchen)" in cat and "без кімнати" in cat


def test_excluded_entities_are_invisible_and_untouchable():
    calls: list = []
    h = _house(calls)
    h.exclude = ["cover.*", "lock.front"]
    asyncio.run(h.refresh(force=True))
    assert set(h.devices) == {"light.kitchen", "sensor.bedroom_t", "vacuum.s8"}
    assert "not in the house" in asyncio.run(h.run("home_control", {"entity_id": "cover.garage", "service": "open_cover",
                                                                     "confirmed": True}))
    assert calls == []


def test_vacuum_cleans_rooms_by_name_with_repeats():
    calls: list = []
    h = _house(calls)
    asyncio.run(h.refresh(force=True))
    assert h.rooms == {"vacuum.s8": {"Коридор": 16, "Кухня": 17, "Вітальня": 19}}
    assert "Вітальня (також «приймальня»)" in h.catalog() and "clean_rooms" in h.catalog()
    run = lambda **d: json.loads(asyncio.run(h.run("home_control", {"entity_id": "vacuum.s8", "service": "clean_rooms",
                                                                    "data": d})))
    assert run(rooms=["приймальня", "кухня"], repeat=2) == {"done": True, "cleaning": ["Вітальня", "Кухня"], "repeat": 2}
    assert calls[-1] == ("/api/services/vacuum/send_command", {"entity_id": "vacuum.s8", "command": "app_segment_clean",
                                                               "params": [{"segments": [19, 17], "repeat": 2}]})
    assert run(rooms="Коридор", repeat=9)["repeat"] == 3                     # at most three passes
    n = len(calls)
    out = asyncio.run(h.run("home_control", {"entity_id": "vacuum.s8", "service": "clean_rooms",
                                             "data": {"rooms": ["Гараж"]}}))
    assert "unknown room" in out and "Кухня" in out and len(calls) == n


def test_plumbing_and_diagnostics_stay_out_of_his_list():
    h = _house([])
    orig = h._ws

    async def ws(*commands):
        entities, devices, areas = await orig(*commands)
        return [entities + [{"entity_id": "sensor.plug_linkquality", "entity_category": "diagnostic"},
                            {"entity_id": "switch.plug_child_lock", "entity_category": "config"},
                            {"entity_id": "light.old", "hidden_by": "user"}], devices, areas]
    h._ws = ws
    extra = [{"entity_id": e, "state": "on", "attributes": {}} for e in
             ("sensor.plug_linkquality", "switch.plug_child_lock", "light.old", "update.plug", "sun.sun")]
    STATES.extend(extra)
    try:
        asyncio.run(h.refresh(force=True))
    finally:
        del STATES[-len(extra):]
    assert not {e["entity_id"] for e in extra} & set(h.devices) and "light.kitchen" in h.devices
    h.include = ["switch.*_child_lock"]
    STATES.extend(extra)
    try:
        asyncio.run(h.refresh(force=True))
    finally:
        del STATES[-len(extra):]
    assert "switch.plug_child_lock" in h.devices and "sensor.plug_linkquality" not in h.devices


def test_status_keeps_only_useful_attributes():
    h = _house([])
    asyncio.run(h.refresh(force=True))
    rows = json.loads(asyncio.run(h.run("home_status", {"entity_ids": ["sensor.bedroom_t"]})))
    assert rows == [{"entity_id": "sensor.bedroom_t", "name": "Температура спальня", "state": "21.5",
                     "unit_of_measurement": "°C"}]


def test_status_never_returns_the_whole_house():
    h = _house([])
    asyncio.run(h.refresh(force=True))
    for ids in ([], ["sensor.nope"]):
        assert asyncio.run(h.run("home_status", {"entity_ids": ids})).startswith("name the devices")


def test_control_calls_the_service_of_the_entity_domain():
    calls: list = []
    h = _house(calls)
    asyncio.run(h.refresh(force=True))
    out = json.loads(asyncio.run(h.run("home_control", {"entity_id": "light.kitchen", "service": "light.turn_on",
                                                        "data": {"brightness_pct": 40}})))
    assert out == {"done": True, "state": "on"}
    assert calls == [("/api/services/light/turn_on", {"brightness_pct": 40, "entity_id": "light.kitchen"})]


def test_refuses_unknown_read_only_and_bad_services():
    calls: list = []
    h = _house(calls)
    asyncio.run(h.refresh(force=True))
    run = lambda **a: asyncio.run(h.run("home_control", a))
    assert "not in the house" in run(entity_id="switch.nope", service="turn_on")
    assert "only be read" in run(entity_id="sensor.bedroom_t", service="turn_on")
    assert "bad service" in run(entity_id="light.kitchen", service="../config")
    assert calls == []


def test_opening_the_house_needs_a_confirmed_yes():
    calls: list = []
    h = _house(calls)
    asyncio.run(h.refresh(force=True))
    run = lambda **a: asyncio.run(h.run("home_control", a))
    assert "needs confirmation" in run(entity_id="cover.garage", service="open_cover")
    assert "needs confirmation" in run(entity_id="lock.front", service="unlock")
    assert calls == []
    assert "done" in run(entity_id="cover.blinds", service="open_cover")        # blinds are not a door
    assert "done" in run(entity_id="lock.front", service="lock")                # locking is always fine
    assert "done" in run(entity_id="cover.garage", service="open_cover", confirmed=True)
    assert [c[0] for c in calls] == ["/api/services/cover/open_cover", "/api/services/lock/lock",
                                     "/api/services/cover/open_cover"]


def test_ha_down_is_reported_not_raised():
    h = House(Settings(zhuzhyk_token=TOKEN, ha_url="http://ha:8123", ha_token="tok"),
              client=httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))))

    async def ws(*c):
        raise OSError("connection refused")
    h._ws = ws
    asyncio.run(h.refresh(force=True))
    assert h.devices == {} and h.catalog() == "" and "refused" in h.error
    h.devices = {"light.kitchen": {"name": "x", "area": "", "domain": "light", "device_class": ""}}
    assert "HTTP 500" in asyncio.run(h.run("home_control", {"entity_id": "light.kitchen", "service": "turn_on"}))


def test_announce_reaches_the_tv():
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), brain=FakeBrain())
    with TestClient(app) as client:
        assert client.post("/api/announce", json={"text": "Пральна машина закінчила"}).status_code == 401
        with client.websocket_connect(f"/ws?token={TOKEN}") as ws:
            ws.receive_json()   # session.ready
            r = client.post("/api/announce", json={"text": "Пральна машина закінчила"}, headers=AUTH)
            assert r.json()["ok"] is True
            msg = ws.receive_json()
            while msg["type"] != "announce":
                msg = ws.receive_json()
            assert msg["payload"]["text"] == "Пральна машина закінчила"


def _strip(calls: list) -> House:
    """The house with one WLED light: its effects, palette, speed and intensity."""
    light = {"entity_id": "light.led", "state": "on", "attributes": {
        "friendly_name": "Стрічка", "brightness": 13, "rgb_color": [255, 255, 255], "effect": "Solid",
        "effect_list": ["Solid", "Gravcenter", "GEQ", "Brand New", "RSVD"]}}
    more = [light, {"entity_id": "select.pal", "state": "Default", "attributes": {"options": ["Default", "Party"]}},
            {"entity_id": "number.sx", "state": "100", "attributes": {}},
            {"entity_id": "number.ix", "state": "90", "attributes": {}}]

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/states":
            return httpx.Response(200, json=more)
        calls.append((req.url.path.removeprefix("/api/services/"), json.loads(req.content)))
        return httpx.Response(200, json=[])

    h = House(Settings(zhuzhyk_token=TOKEN, ha_url="http://ha:8123/", ha_token="tok"),
              client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))

    async def ws(*commands):
        e = lambda i, tk=None: {"entity_id": i, "platform": "wled", "device_id": "w", "translation_key": tk}
        return [[e("light.led"), {**e("select.pal", "color_palette"), "entity_category": "config"},
                 {**e("number.sx", "speed"), "entity_category": "config"},
                 {**e("number.ix", "intensity"), "entity_category": "config"}], [], []]
    h._ws = ws
    asyncio.run(h.refresh(force=True))
    return h


def _led(h: House, service: str, **data) -> str:
    return asyncio.run(h.run("home_control", {"entity_id": "light.led", "service": service, "data": data}))


def test_light_mode_is_set_whole_and_put_back():
    calls: list = []
    h = _strip(calls)
    out = json.loads(_led(h, "light.set_effect", effect="gravcenter", palette="party", speed=999, brightness_pct=50))
    assert out["effect"] == "Gravcenter" and out["hears_music"] is True
    assert calls == [("select/select_option", {"entity_id": "select.pal", "option": "Party"}),
                     ("number/set_value", {"entity_id": "number.sx", "value": 255.0}),
                     ("number/set_value", {"entity_id": "number.ix", "value": 128.0}),
                     ("light/turn_on", {"entity_id": "light.led", "effect": "Gravcenter", "brightness": 128})]
    _led(h, "set_effect", effect="GEQ")          # the second mode does not become «як було»
    calls.clear()
    assert json.loads(_led(h, "effect_back"))["effect"] == "Solid"
    assert calls[0][1]["option"] == "Default" and calls[1][1]["value"] == 100.0
    assert calls[-1][1] == {"entity_id": "light.led", "effect": "Solid", "brightness": 13, "rgb_color": [255, 255, 255]}
    assert "nothing to return" in _led(h, "effect_back")


def test_unknown_mode_or_palette_changes_nothing():
    calls: list = []
    h = _strip(calls)
    assert "Gravcenter" in _led(h, "set_effect", effect="Gravcentre")
    assert "Party" in _led(h, "set_effect", effect="GEQ", palette="Дискотека")
    assert calls == [] and h.before == {}


def test_wled_secondary_controls_respect_exclusions_and_require_device_id():
    calls = []
    house = _strip(calls)
    house.exclude = ["select.*", "number.sx"]
    asyncio.run(house.refresh(force=True))
    _led(house, "set_effect", effect="GEQ", palette="Party")
    assert [data["entity_id"] for _, data in calls] == ["number.ix", "light.led"]
    original = house._ws

    async def without_device(*commands):
        rows = await original(*commands)
        for entity in rows[0]:
            entity.pop("device_id")
        return rows

    house._ws = without_device
    house.exclude = []
    asyncio.run(house.refresh(force=True))
    calls.clear()
    _led(house, "effect_back")
    assert [data["entity_id"] for _, data in calls] == ["light.led"]


def test_the_guide_comes_only_with_a_light_that_has_modes():
    h = _strip([])
    assert "Стрічка (light.led)" in h.catalog() and "set_effect" in h.catalog()
    assert [t["name"] for t in h.tools()][-1] == "light_modes"
    text = asyncio.run(h.run("light_modes", {"groups": ["sound_loudness"]}))
    assert "Gravcenter:" in text and "Puddles:" not in text and "Brand New" in text
    plain = _house([])
    asyncio.run(plain.refresh(force=True))
    assert "set_effect" not in plain.catalog() and len(plain.tools()) == 2


def test_the_short_guide_names_exactly_the_modes_that_hear():
    from app import wled
    hears = wled.GUIDE.split("- loudness and beat:")[1].split("All others")[0]
    named = {n.strip() for part in hears.replace("- pitch, bass and voice apart:", ",").split(";") for n in
             part.replace("\n", " ").replace(".", "").split(",")} - {""}
    assert {" ".join(n.split()) for n in named} == wled.HEARS_SOUND - {"Akemi"}
