import asyncio
import json
import time

import httpx
import pytest

from app.ai.brain import ClaudeBrain
from app.config import Settings
from app import geo
from app.geo import PROVIDERS, RETRY_SECONDS, Geo, distance_km
from app.weather import Weather

from test_api import TOKEN
from test_weather import _raw

UZH = {"city": "Uzhhorod", "latitude": 48.6167, "longitude": 22.3, "timezone": "Europe/Uzhgorod"}
LVIV = {"city": "Lviv", "latitude": 49.8397, "longitude": 24.0297, "timezone": "Europe/Kyiv"}


@pytest.fixture(autouse=True)
def _auto_location(monkeypatch):
    """conftest pins WEATHER_LAT=0 (weather off); these tests need the automatic place. The built-in fallback is
    Kyiv; these cases start from Uzhhorod, where an ISP registered in Kyiv makes IP lookups disagree."""
    monkeypatch.delenv("WEATHER_LAT", raising=False)
    monkeypatch.delenv("WEATHER_LON", raising=False)
    monkeypatch.setattr(geo, "FALLBACK", ("Ужгород", 48.6208, 22.2879))


def _settings(tmp_path=None, **kw):
    return Settings(_env_file=None, zhuzhyk_token=TOKEN, serve_frontend=False,
                    weather_file=str(tmp_path / "state.json") if tmp_path else "", **kw)


class Net:
    """Fake internet: host -> handler(request) or a Response; records every request."""

    def __init__(self, routes):
        self.routes, self.seen = routes, []

    def __call__(self, req: httpx.Request):
        self.seen.append(req)
        r = self.routes.get(req.url.host)
        if r is None:
            raise httpx.ConnectError("no route")
        return r(req) if callable(r) else r


def _geo(settings, routes):
    net = Net(routes)
    return Geo(settings, client=httpx.AsyncClient(transport=httpx.MockTransport(net))), net


def _uk(name):
    return httpx.Response(200, json={"results": [
        {"name": "Ужгород (інший)", "latitude": 10.0, "longitude": 10.0},
        {"name": name, "latitude": 48.62, "longitude": 22.29}]})


def test_explicit_coordinates_or_auto_off_pin_the_place_and_never_look_it_up():
    for s in (_settings(weather_lat=50.45, weather_lon=30.52, weather_city="Київ"),
              _settings(weather_auto=False)):
        g, net = _geo(s, {})
        assert not g.auto and g.place.source == "config" and not g.due()
        assert asyncio.run(g.refresh()) is False and net.seen == []
    assert _geo(_settings(weather_auto=False), {})[0].place.as_dict() == {
        "city": "Київ", "lat": 50.4501, "lon": 30.5234, "tz": "Europe/Kyiv", "source": "config"}


def test_lookup_finds_the_city_in_ukrainian_and_caches_it(tmp_path):
    g, net = _geo(_settings(tmp_path), {"ipapi.co": httpx.Response(200, json=UZH),
                                         "geocoding-api.open-meteo.com": _uk("Ужгород")})
    assert g.auto and g.place.source == "default" and g.place.city == "Ужгород" and g.due()
    assert asyncio.run(g.refresh()) is False                 # Uzhhorod is ~1 km from the default: not a move
    assert g.place.as_dict() == {"city": "Ужгород", "lat": 48.6167, "lon": 22.3, "tz": "Europe/Uzhgorod",
                                 "source": "ip"}
    assert not g.due()
    # privacy: bare requests only, no token, no names
    for req in net.seen:
        assert "authorization" not in req.headers and TOKEN not in str(req.url)
    hosts = [r.url.host for r in net.seen]
    assert set(hosts) == {"ipapi.co", "ipwho.is", "ip-api.com", "geocoding-api.open-meteo.com"}   # all asked
    assert hosts.count("geocoding-api.open-meteo.com") == 1

    saved = json.loads((tmp_path / "place.json").read_text(encoding="utf-8"))
    assert saved["city"] == "Ужгород" and saved["names"] == {"Uzhhorod": "Ужгород"}
    offline, _ = _geo(_settings(tmp_path), {})                # a restart without internet
    assert offline.place.city == "Ужгород" and offline.place.source == "cache"
    assert asyncio.run(offline.refresh()) is False and offline.place.source == "cache"   # still the cached place


LVIV_UK = httpx.Response(200, json={"results": [{"name": "Львів", "latitude": 49.84, "longitude": 24.02}]})
IP_API_UZH = httpx.Response(200, json={"status": "success", "city": "Uzhhorod", "lat": 48.6, "lon": 22.3,
                                       "timezone": "Europe/Kyiv"})
IPWHO_KYIV = httpx.Response(200, json={"success": True, "city": "Kyiv", "latitude": 50.45, "longitude": 30.52,
                                       "timezone": {"id": "Europe/Kyiv"}})


def test_a_move_needs_two_providers_to_agree_and_bad_answers_are_ignored():
    g, net = _geo(_settings(), {
        "ipapi.co": httpx.Response(429, json={"error": True, "reason": "RateLimited"}),
        "ipwho.is": httpx.Response(200, json={**LVIV, "success": True, "timezone": {"id": "Europe/Kyiv"}}),
        "ip-api.com": httpx.Response(200, json={"status": "success", "city": "Lviv", "lat": 49.8397, "lon": 24.0297,
                                                "timezone": "Europe/Kyiv"}),
        "geocoding-api.open-meteo.com": LVIV_UK,
    })
    assert asyncio.run(g.refresh()) is True                  # Uzhhorod -> Lviv is ~185 km: a move
    assert (g.place.city, g.place.source, g.place.lat) == ("Львів", "ip", 49.8397)
    assert next(r for r in net.seen if r.url.host == "ip-api.com").url.scheme == "http"   # HTTP only: the last
    assert PROVIDERS[-1][0].startswith("http://ip-api.com")

    # an answer without coordinates does not count
    g, _ = _geo(_settings(), {
        "ipwho.is": httpx.Response(200, json={"success": True, "city": "Lviv", "latitude": None, "longitude": None}),
        "ip-api.com": httpx.Response(200, json={"status": "success", "city": "Lviv", "lat": 49.8397, "lon": 24.0297}),
    })
    assert asyncio.run(g.refresh()) is False and g.place.source == "default"   # one lone far answer: stay


IPWHO_KYIV_CO = httpx.Response(200, json={"city": "Kyiv", "latitude": 50.4547, "longitude": 30.5238, "timezone": "Europe/Kyiv"})


def test_isp_registered_in_kyiv_does_not_move_the_home():
    """The real answers from this household's connection: one provider says Kyiv (the ISP), one Uzhhorod."""
    g, _ = _geo(_settings(), {"ipapi.co": httpx.Response(429), "ipwho.is": IPWHO_KYIV, "ip-api.com": IP_API_UZH,
                              "geocoding-api.open-meteo.com": _uk("Ужгород")})
    assert asyncio.run(g.refresh()) is False
    assert (g.place.city, g.place.source, g.place.lat) == ("Ужгород", "ip", 48.6)
    alone, _ = _geo(_settings(), {"ipwho.is": IPWHO_KYIV})          # Kyiv alone is not believed either
    assert asyncio.run(alone.refresh()) is False and alone.place.source == "default" and not alone.ok
    # the live case on 17.12: two services said Kyiv, one Uzhhorod -> still Uzhhorod (the majority is wrong)
    two, _ = _geo(_settings(), {"ipapi.co": IPWHO_KYIV_CO, "ipwho.is": IPWHO_KYIV, "ip-api.com": IP_API_UZH,
                                "geocoding-api.open-meteo.com": _uk("Ужгород")})
    asyncio.run(two.refresh())
    assert two.place.city == "Ужгород"


def test_no_answer_keeps_the_default_and_retries_in_an_hour():
    g, _ = _geo(_settings(), {"ipapi.co": httpx.Response(500), "ipwho.is": httpx.Response(200, json={"success": False})})
    assert asyncio.run(g.refresh()) is False
    assert g.place.source == "default" and g.place.city == "Ужгород"
    assert not g.due(time.time() + RETRY_SECONDS - 5) and g.due(time.time() + RETRY_SECONDS + 5)
    # an English name stays when the geocoder is down
    g, _ = _geo(_settings(), {"ip-api.com": IP_API_UZH})
    asyncio.run(g.refresh())
    assert (g.place.city, g.place.tz, g.place.source) == ("Uzhhorod", "Europe/Kyiv", "ip")


def test_distance():
    assert distance_km(48.6208, 22.2879, 48.6167, 22.3) < 2
    assert 180 < distance_km(48.6208, 22.2879, 49.8397, 24.0297) < 190


def test_weather_follows_the_detected_place():
    calls = []

    def meteo(req):
        calls.append(req.url.params)
        return httpx.Response(200, json=_raw())

    s = _settings()
    g, _ = _geo(s, {"ipapi.co": httpx.Response(200, json=LVIV),
                    "ipwho.is": httpx.Response(200, json={**LVIV, "success": True, "timezone": {"id": "Europe/Kyiv"}}),
                    "geocoding-api.open-meteo.com": LVIV_UK})
    w = Weather(s, geo=g)
    w.client = httpx.AsyncClient(transport=httpx.MockTransport(meteo))
    assert asyncio.run(g.refresh()) is True and asyncio.run(w.refresh()) is True
    assert calls[0]["latitude"] == "49.8397" and calls[0]["longitude"] == "24.0297"
    assert calls[0]["timezone"] == "Europe/Kyiv"             # the app's clock stays Kyiv time
    p = w.payload()
    assert p["city"] == "Львів" and p["place"] == {"city": "Львів", "lat": 49.8397, "lon": 24.0297,
                                                   "tz": "Europe/Kyiv", "source": "ip"}
    assert w.context_line().startswith("Погода вдома (Львів) зараз:")
    note = ClaudeBrain(s, client=object(), weather=w.context_line, home=lambda: g.place.city)._now_note()
    assert "Місто дому: Львів." in note


def test_home_city_is_geocoded_once_and_pins_the_home(tmp_path):
    berlin = httpx.Response(200, json={"results": [{"name": "Berlin", "latitude": 52.52437, "longitude": 13.41053,
                                                    "timezone": "Europe/Berlin"}]})
    s = _settings(tmp_path, home_city=" Berlin ", default_language="en")
    g, net = _geo(s, {"geocoding-api.open-meteo.com": berlin})
    assert not g.auto and g.home_query == "Berlin" and g.place.source == "default" and g.due()
    assert asyncio.run(g.refresh()) is True                  # from the fallback to Berlin: a move
    assert g.place.as_dict() == {"city": "Berlin", "lat": 52.5244, "lon": 13.4105, "tz": "Europe/Berlin",
                                 "source": "config"}
    assert not g.due() and [r.url.host for r in net.seen] == ["geocoding-api.open-meteo.com"]   # no IP lookups
    assert net.seen[0].url.params["name"] == "Berlin" and net.seen[0].url.params["language"] == "en"
    again, net2 = _geo(_settings(tmp_path, home_city="Berlin"), {})   # a restart: from the cache, no request
    assert again.place.city == "Berlin" and again.place.source == "cache" and not again.due() and not net2.seen
    other, _ = _geo(_settings(tmp_path, home_city="Lviv"), {})         # another HOME_CITY: looked up anew
    assert other.place.source == "default" and other.place.city == "Lviv" and other.due()
    # explicit coordinates win over HOME_CITY
    pinned, _ = _geo(_settings(home_city="Berlin", weather_lat=50.45, weather_lon=30.52), {})
    assert pinned.home_query == "" and pinned.place.source == "config" and not pinned.due()


def test_home_city_not_found_keeps_the_fallback_and_retries():
    g, _ = _geo(_settings(home_city="Nowhereville"), {"geocoding-api.open-meteo.com": httpx.Response(200, json={})})
    assert asyncio.run(g.refresh()) is False and g.place.source == "default" and not g.ok
    assert not g.due(time.time() + 60) and g.due(time.time() + RETRY_SECONDS + 5)
