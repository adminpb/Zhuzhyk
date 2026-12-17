"""Where the home is, found automatically: IP geolocation of the household's internet connection.

The TV has no GPS and no Google location services, but it shares the public IP with this PC, so the
backend asks a free keyless service where that IP is. Nothing is sent except the bare request (no token,
no names). The result is checked daily and cached next to the weather cache, so a restart without
internet still knows the city.

Precedence for the place the weather is shown for:
  1. config  - WEATHER_LAT / WEATHER_LON set explicitly, or WEATHER_AUTO=0 (then the configured coordinates);
               or HOME_CITY: that city, geocoded once (Open-Meteo, keyless) and cached;
  2. ip      - the lookup made by this run;
  3. cache   - the last lookup, saved to a file;
  4. default - FALLBACK (Kyiv), until anything better is known.

IP geolocation is often wrong: many providers place a regional ISP where it is registered (in Ukraine:
Kyiv). So all providers are asked at once and the place changes only when they agree: an answer near the
current place confirms it; a move needs at least two providers within AGREE_KM of each other.

The app's clock is TIMEZONE time: the detected timezone is only reported (`tz`), never used for time.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable

import httpx

from .config import Settings

log = logging.getLogger("zhuzhyk.geo")

REFRESH_SECONDS = 24 * 3600     # a household rarely moves
RETRY_SECONDS = 3600            # after a lookup with no usable answer
MOVED_KM = 20.0                 # closer than this is the same place (IP locations wobble a little)
AGREE_KM = 50.0                 # two answers this close name the same place
GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"   # the city's Ukrainian name (same keyless provider)
# The last resort, before anything better is known: (city, lat, lon).
FALLBACK = ("Київ", 50.4501, 30.5234)


@dataclass
class Place:
    city: str
    lat: float
    lon: float
    tz: str
    source: str                 # "ip" | "config" | "cache" | "default"

    def as_dict(self) -> dict:
        return asdict(self)


def distance_km(a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> float:
    """Great-circle distance (haversine)."""
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lon - a_lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(h)))


def _coords(lat: Any, lon: Any) -> tuple[float, float] | None:
    try:
        la, lo = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (-90 <= la <= 90 and -180 <= lo <= 180) or (la == 0 and lo == 0) or math.isnan(la + lo):
        return None
    return la, lo


# Each provider: (url, parser). A parser returns (city, lat, lon, tz) or None for an unusable answer.
def _ipapi_co(d: dict) -> tuple | None:
    if d.get("error"):
        return None
    return d.get("city"), d.get("latitude"), d.get("longitude"), d.get("timezone")


def _ipwho_is(d: dict) -> tuple | None:
    if d.get("success") is False:
        return None
    tz = d.get("timezone")
    return d.get("city"), d.get("latitude"), d.get("longitude"), tz.get("id") if isinstance(tz, dict) else tz


def _ip_api_com(d: dict) -> tuple | None:
    if d.get("status") != "success":
        return None
    return d.get("city"), d.get("lat"), d.get("lon"), d.get("timezone")


PROVIDERS: list[tuple[str, Callable[[dict], tuple | None]]] = [
    ("https://ipapi.co/json/", _ipapi_co),
    ("https://ipwho.is/", _ipwho_is),
    ("http://ip-api.com/json/?fields=status,city,lat,lon,timezone", _ip_api_com),   # HTTP only: the last resort
]


def choose(answers: list[Place], current: Place) -> Place | None:
    """The answer to believe, or None (stay where we are).

    Any answer near the current place confirms it. A move needs every provider that answered (at least two)
    to agree: on some connections two of three services name the ISP's head office in another city and only one
    the real town, so a majority is not enough.
    """
    near = [a for a in answers if distance_km(a.lat, a.lon, current.lat, current.lon) <= AGREE_KM]
    if near:
        return near[0]
    if len(answers) >= 2 and all(distance_km(a.lat, a.lon, answers[0].lat, answers[0].lon) <= AGREE_KM for a in answers):
        return answers[0]
    return None


class Geo:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self.s = settings
        explicit = {"weather_lat", "weather_lon"} & settings.model_fields_set
        # HOME_CITY pins the home to that city (geocoded once), unless coordinates are pinned explicitly
        self.home_query = "" if explicit or not settings.weather_auto else " ".join(settings.home_city.split())
        self.auto = bool(settings.weather_auto) and not explicit and not self.home_query
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(5.0, connect=3.0), follow_redirects=True)
        self.file = Path(settings.weather_file).with_name("place.json") if settings.weather_file else None
        self.names: dict[str, str] = {}          # English city name -> Ukrainian (cached with the place)
        self.attempted = 0.0                     # time.time() of the last lookup
        self.ok = False                          # whether that lookup succeeded
        if self.home_query:
            self.place = self._load() or self.default(self.home_query)
        elif not self.auto:
            self.place = Place(settings.weather_city, settings.weather_lat, settings.weather_lon, settings.timezone,
                               "config")
        else:
            self.place = self._load() or self.default()

    def default(self, city: str = "") -> Place:
        name, lat, lon = FALLBACK
        return Place(city or name, lat, lon, self.s.timezone, "default")

    async def close(self) -> None:
        await self.client.aclose()

    def due(self, now: float | None = None) -> bool:
        if self.home_query:       # HOME_CITY: geocoded once (then cached), retried hourly until it works
            if self.place.source != "default":
                return False
            return not self.attempted or (now or time.time()) - self.attempted >= RETRY_SECONDS
        if not self.auto:
            return False
        if not self.attempted:
            return True
        return (now or time.time()) - self.attempted >= (REFRESH_SECONDS if self.ok else RETRY_SECONDS)

    async def _ask(self, url: str, parse: Callable[[dict], tuple | None]) -> Place | None:
        host = url.split("/")[2]
        try:
            r = await self.client.get(url, headers={"Accept": "application/json"})
            r.raise_for_status()
            got = parse(r.json())
        except Exception as e:  # noqa: BLE001 - one silent provider is normal
            log.info("geo %s: %s", host, e)
            return None
        if not got:
            return None
        city, lat, lon, tz = got
        c = _coords(lat, lon)
        if c is None or not str(city or "").strip():
            log.info("geo %s: no usable coordinates/city", host)
            return None
        return Place(str(city).strip(), round(c[0], 4), round(c[1], 4), str(tz or self.s.timezone), "ip")

    async def lookup(self) -> list[Place]:
        """Every provider's usable answer, in provider order (asked at once). Never raises."""
        answers = await asyncio.gather(*(self._ask(url, parse) for url, parse in PROVIDERS))
        return [a for a in answers if a]

    async def _ukrainian(self, place: Place) -> str:
        """The city's Ukrainian name from Open-Meteo's geocoder (the nearest match); the original if none."""
        if place.city in self.names:
            return self.names[place.city]
        name = place.city
        try:
            r = await self.client.get(GEOCODE, params={"name": place.city, "count": 5, "language": "uk",
                                                       "format": "json"})
            r.raise_for_status()
            best = None
            for res in r.json().get("results") or []:
                c = _coords(res.get("latitude"), res.get("longitude"))
                if c and res.get("name"):
                    d = distance_km(place.lat, place.lon, *c)
                    if d < 50 and (best is None or d < best[0]):
                        best = (d, res["name"])
            if best:
                name = best[1]
        except Exception as e:  # noqa: BLE001 - the English name will do
            log.info("geo: no Ukrainian name for %s: %s", place.city, e)
            return name
        self.names[place.city] = name
        return name

    async def geocode(self, query: str) -> Place | None:
        """HOME_CITY -> coordinates and the city's name in the home language (Open-Meteo's geocoder). Never raises."""
        lang = (self.s.default_language or "uk")[:2]
        try:
            r = await self.client.get(GEOCODE, params={"name": query, "count": 1, "language": lang, "format": "json"})
            r.raise_for_status()
            res = (r.json().get("results") or [None])[0]
        except Exception as e:  # noqa: BLE001 - retried later, the fallback stays meanwhile
            log.warning("geo: HOME_CITY %r not geocoded: %s", query, e)
            return None
        c = _coords(res.get("latitude"), res.get("longitude")) if isinstance(res, dict) else None
        if c is None:
            log.warning("geo: HOME_CITY %r not found (check the spelling, the city name only)", query)
            return None
        return Place(str(res.get("name") or query), round(c[0], 4), round(c[1], 4),
                     str(res.get("timezone") or self.s.timezone), "config")

    async def refresh(self) -> bool:
        """Looks the place up again; True when it moved more than MOVED_KM (the weather must follow at once)."""
        if self.home_query:
            if not self.due():
                return False
            self.attempted = time.time()
            found = await self.geocode(self.home_query)
            self.ok = found is not None
            if not found:
                return False
            old, self.place = self.place, found
            self._save()
            log.info("geo: home is %s (%.2f, %.2f, %s) from HOME_CITY", found.city, found.lat, found.lon, found.tz)
            return distance_km(old.lat, old.lon, found.lat, found.lon) > MOVED_KM
        if not self.auto:
            return False
        self.attempted = time.time()
        answers = await self.lookup()
        found = choose(answers, self.place)
        self.ok = found is not None
        if not found:
            if answers:
                log.warning("geo: providers disagree (%s), staying with %s (%s)",
                            ", ".join(a.city for a in answers), self.place.city, self.place.source)
            else:
                log.warning("geo: location not found, staying with %s (%s)", self.place.city, self.place.source)
            return False
        found.city = await self._ukrainian(found)
        old = self.place
        moved = distance_km(old.lat, old.lon, found.lat, found.lon) > MOVED_KM
        self.place = found
        self._save()
        if moved or old.source != "ip":
            log.info("geo: home is %s (%.2f, %.2f, %s)%s", found.city, found.lat, found.lon, found.tz,
                     f", moved from {old.city}" if moved else "")
        return moved

    # -- persistence

    def _save(self) -> None:
        if not self.file:
            return
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            data = {**self.place.as_dict(), "names": self.names, "checked": int(self.attempted * 1000),
                    "query": self.home_query}
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.file)
        except OSError as e:
            log.warning("place not saved: %s", e)

    def _load(self) -> Place | None:
        if not self.file:
            return None
        try:
            d = json.loads(self.file.read_text(encoding="utf-8"))
            c = _coords(d.get("lat"), d.get("lon"))
            if c is None or not d.get("city"):
                return None
            if str(d.get("query") or "") != self.home_query:
                return None      # saved for another HOME_CITY (or by IP lookup while one is set): look it up again
            self.names = {str(k): str(v) for k, v in (d.get("names") or {}).items()}
            return Place(str(d["city"]), c[0], c[1], str(d.get("tz") or self.s.timezone), "cache")
        except FileNotFoundError:
            return None
        except Exception as e:  # noqa: BLE001 - a broken file just means "not known yet"
            log.warning("saved place unreadable: %s", e)
            return None
