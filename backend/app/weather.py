"""The weather outside the window at home: Open-Meteo, refreshed hourly.

One snapshot feeds three places:
  - the TV (`weather.update` over the WebSocket): Жужик's scene emulates it (rain, snow, fog, sun, night);
  - Claude's per-turn context note (`context_line()`), so weather questions need no web search;
  - an occasional morning remark («Бррр… сьогодні морозно»), only when today differs noticeably from yesterday.

Open-Meteo is free and keyless. A failed fetch never breaks anything: the last good data stays, a retry follows.
"""

from __future__ import annotations

import json
import logging
import random
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from .config import Settings
from .geo import Geo

log = logging.getLogger("zhuzhyk.weather")

API = "https://api.open-meteo.com/v1/forecast"
CURRENT = ("temperature_2m,apparent_temperature,weather_code,precipitation,rain,showers,snowfall,cloud_cover,"
           "wind_speed_10m,wind_gusts_10m,is_day,snow_depth")
DAILY = ("weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,"
         "snowfall_sum,sunrise,sunset,wind_gusts_10m_max")
RETRY_SECONDS = 600            # after a failed fetch
FILE_MAX_AGE_MS = 3 * 3600 * 1000   # a saved snapshot older than this is not shown after a restart

# WMO weather code -> (kind, strength 0 light / 1 moderate / 2 heavy, Ukrainian text)
_WMO: dict[int, tuple[str, int, str]] = {
    0: ("clear", 0, "ясно"),
    1: ("partly", 0, "переважно ясно"),
    2: ("partly", 0, "мінлива хмарність"),
    3: ("cloudy", 0, "хмарно"),
    45: ("fog", 1, "туман"),
    48: ("fog", 1, "туман з памороззю"),
    51: ("drizzle", 0, "легка мряка"),
    53: ("drizzle", 1, "мряка"),
    55: ("drizzle", 2, "густа мряка"),
    56: ("sleet", 0, "крижана мряка"),
    57: ("sleet", 2, "крижана мряка"),
    61: ("rain", 0, "невеликий дощ"),
    63: ("rain", 1, "дощ"),
    65: ("rain", 2, "сильний дощ"),
    66: ("sleet", 0, "крижаний дощ"),
    67: ("sleet", 2, "сильний крижаний дощ"),
    71: ("snow", 0, "невеликий сніг"),
    73: ("snow", 1, "сніг"),
    75: ("snow", 2, "сильний снігопад"),
    77: ("snow", 0, "снігова крупа"),
    80: ("rain", 0, "короткочасний дощ"),
    81: ("rain", 1, "злива"),
    82: ("rain", 2, "сильна злива"),
    85: ("snow", 0, "короткочасний сніг"),
    86: ("snow", 2, "сильний снігопад"),
    95: ("storm", 1, "гроза"),
    96: ("storm", 2, "гроза з градом"),
    99: ("storm", 2, "сильна гроза з градом"),
}
_STRENGTH = (0.35, 0.65, 1.0)
_PRECIP_KINDS = {"drizzle", "rain", "sleet", "snow", "storm"}


def wmo(code: int | None) -> tuple[str, int, str]:
    """(kind, strength, text) for a WMO code; unknown codes fall to the nearest family instead of failing."""
    c = int(code or 0)
    if c in _WMO:
        return _WMO[c]
    for lo, hi, key in ((1, 2, 2), (4, 49, 45), (50, 59, 53), (60, 69, 63), (70, 79, 73), (80, 84, 81),
                        (85, 89, 85), (90, 99, 95)):
        if lo <= c <= hi:
            return _WMO[key]
    return _WMO[3]


def kind_of(code: int | None) -> str:
    return wmo(code)[0]


def intensity(code: int | None, precip_mm_h: float = 0.0) -> float:
    """0..1 for the TV's particles: the code's light/moderate/heavy, raised by what really falls (mm/h)."""
    kind, strength, _ = wmo(code)
    if kind == "fog":
        return 0.6
    if kind not in _PRECIP_KINDS:
        return 0.0
    measured = min(1.0, max(0.0, precip_mm_h) / 4.0)    # ~4 mm/h already looks like a downpour
    return round(max(_STRENGTH[strength], measured), 2)


# ---- spoken numbers (the remark is read aloud by TTS, so words, not "−3°")

def _plural(n: int, one: str, few: str, many: str) -> str:
    n = abs(n)
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def degrees(x: float) -> str:
    n = round(x)
    return f"{'мінус ' if n < 0 else ''}{abs(n)} {_plural(n, 'градус', 'градуси', 'градусів')}"


def _short(x: float) -> str:
    """Compact form for Claude's context: −3°."""
    n = round(x)
    return f"{'−' if n < 0 else ''}{abs(n)}°"


# ---- the morning remark

_REMARKS: dict[str, tuple[str, ...]] = {
    "storm": (
        "Сьогодні обіцяють грозу! Парасольку з собою, і обережно надворі.",
        "Ой-ой, сьогодні буде гриміти. Не забудь парасольку!",
        "Сьогодні можлива гроза. Краще мати парасольку під рукою!",
    ),
    "frost": (
        "Бррр… сьогодні зранку морозно, до {min}. Одягайся тепліше!",
        "Ой, вдарив мороз, аж {min}! Шапку й рукавиці не забудь.",
        "Сьогодні морозяно, до {min}. Вдягайся тепленько!",
    ),
    "very_cold": (
        "Бррр, справжній мороз: навіть удень лише {max}. Вдягайся дуже тепло!",
        "Ух, морозяка! Навіть удень до {max}. Одягнися як капустка!",
        "Сьогодні лютий холод, удень не тепліше {max}. Шарф обов'язково!",
    ),
    "snow": (
        "Ого, на вулиці сніг обіцяють! Шапку не забудь.",
        "Сьогодні буде сніжити! Тепле взуття обов'язково.",
        "Ура, сьогодні сніжок! Вдягайся тепліше і обережно на дорозі.",
    ),
    "drop": (
        "Сьогодні похолодає на {delta}. Вдягнися тепліше, ніж учора!",
        "Ого, сьогодні значно холодніше, ніж учора: лише до {max}. Одягайся тепліше!",
        "Сьогодні різко похолодало, вдень лише {max}. Візьми щось тепле!",
    ),
    "rise": (
        "Сьогодні потеплішає на {delta}! Можна вдягтися легше.",
        "Ого, сьогодні значно тепліше, ніж учора: аж до {max}!",
        "Сьогодні тепліє, до {max}. Гарного дня!",
    ),
    "rain": (
        "Сьогодні, схоже, буде дощ. Не забудь парасольку!",
        "Сьогодні обіцяють дощик, ймовірність {prob} відсотків. Парасолька не завадить!",
        "Сьогодні буде дощ, тож парасольку з собою!",
    ),
    "drizzle": (
        "Буде моросити дощик, не забудь парасольку!",
        "Сьогодні мрячитиме. Парасолька точно знадобиться!",
        "Сьогодні буде моросити, ймовірність {prob} відсотків. Візьми парасольку!",
    ),
    "heat": (
        "Сьогодні спекотно, до {max}. Пий більше води!",
        "Ух, сьогодні спека, аж {max}! Тримайся в тіні.",
        "Сьогодні буде жарко, до {max}. Не забудь водичку й панамку!",
    ),
    "wind": (
        "Сьогодні сильний вітер, пориви до {gust}. Тримай шапку міцно!",
        "Ух, сьогодні вітрюган! Вдягнися так, щоб не продуло.",
        "Сьогодні дуже вітряно. Обережно надворі!",
    ),
    "fog": (
        "Зранку туман, нічого не видно! Обережно на дорозі.",
        "Ой, за вікном туман, як молоко. Не поспішай на дорозі!",
        "Сьогодні туманний ранок. Будь обережним на дорозі!",
    ),
}


def morning_rule(today: dict, yesterday: dict | None, current: dict | None = None,
                 hour: int = 8) -> str | None:
    """The most important thing worth saying about today, or None when the day is ordinary.

    `today` / `yesterday`: {"min","max","precip_prob","precip_sum","snow_sum","code","gust"}.
    """
    kind = kind_of(today.get("code"))
    tmin, tmax = today.get("min"), today.get("max")
    y = yesterday or {}
    if kind == "storm":
        return "storm"
    if tmin is not None and tmin <= -3 and y.get("min") is not None and y["min"] > -1:
        return "frost"
    if tmax is not None and tmax <= -5:
        return "very_cold"
    if (today.get("snow_sum") or 0) > 0.5 or kind == "snow":
        return "snow"
    if tmax is not None and y.get("max") is not None:
        if tmax <= y["max"] - 6:
            return "drop"
        if tmax >= y["max"] + 7:
            return "rise"
    # rain is news only after a dry-ish day: after a wet one it is just more of the same
    if (today.get("precip_prob") or 0) >= 60 and kind in ("rain", "drizzle") and (y.get("precip_sum") or 0) < 1:
        return "drizzle" if kind == "drizzle" else "rain"
    if tmax is not None and tmax >= 30:
        return "heat"
    if (today.get("gust") or 0) >= 15:
        return "wind"
    if kind == "fog" or (current and kind_of(current.get("code")) == "fog" and hour < 11):
        return "fog"
    return None


def morning_text(rule: str, date: str, today: dict, yesterday: dict | None) -> str:
    """One remark for the rule, chosen by the date: the same all day long, a different one tomorrow."""
    options = _REMARKS[rule]
    template = random.Random(f"{date}:{rule}").choice(options)
    y = yesterday or {}
    delta = abs(round((today.get("max") or 0) - (y.get("max") or 0)))
    gust = round(today.get("gust") or 0)
    return template.format(
        min=degrees(today.get("min") or 0), max=degrees(today.get("max") or 0),
        delta=degrees(delta), prob=round(today.get("precip_prob") or 0),
        gust=f"{gust} {_plural(gust, 'метр', 'метри', 'метрів')} за секунду",
    )


def morning(date: str, today: dict, yesterday: dict | None, current: dict | None = None,
            hour: int = 8) -> dict | None:
    rule = morning_rule(today, yesterday, current, hour)
    return {"date": date, "text": morning_text(rule, date, today, yesterday)} if rule else None


# ---- the service

def _num(v: Any, default: float | None = 0.0) -> float | None:
    try:
        return float(v) if v is not None else default
    except (TypeError, ValueError):
        return default


def _r(x: float, digits: int = 1) -> float:
    return round(x, digits) + 0.0        # + 0.0 turns -0.0 into 0.0: the TV must never show "−0°"


def _col(daily: dict, key: str, i: int) -> Any:
    col = daily.get(key) or []
    return col[i] if 0 <= i < len(col) else None


class Weather:
    def __init__(self, settings: Settings, clock: Callable[[], int] | None = None, geo: Geo | None = None):
        self.s = settings
        self.geo = geo or Geo(settings)      # where home is (HOME_CITY / config / IP geolocation / cache / default)
        self._own_geo = geo is None
        self.now_ms: Callable[[], int] = clock or (lambda: int(time.time() * 1000))   # NTP-corrected (app/ntp.py)
        self.client = httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=4.0))
        self.file = Path(settings.weather_file) if settings.weather_file else None
        try:
            self.tz = ZoneInfo(settings.timezone)
        except ZoneInfoNotFoundError:
            self.tz = ZoneInfo("Europe/Kyiv")
        self.raw: dict | None = None        # the last Open-Meteo answer (kept so a restart can rebuild everything)
        self.updated = 0                    # epoch ms of that fetch
        self.snapshot: dict | None = None
        self.tomorrow: dict | None = None   # only for Claude's context: "what about tomorrow" needs no search
        if self.enabled:
            self._load()

    @property
    def enabled(self) -> bool:
        return bool(self.s.weather_lat)      # weather_lat=0 switches the weather off

    async def close(self) -> None:
        await self.client.aclose()
        if self._own_geo:
            await self.geo.close()

    # -- fetching

    async def refresh(self) -> bool:
        """Fetches fresh weather; False (old data kept) when the service is off or unreachable."""
        if not self.enabled:
            return False
        params = {
            "latitude": self.geo.place.lat, "longitude": self.geo.place.lon,
            "current": CURRENT, "daily": DAILY, "past_days": 1, "forecast_days": 2,
            "timezone": self.s.timezone, "wind_speed_unit": "ms",
        }
        try:
            r = await self.client.get(API, params=params)
            r.raise_for_status()
            raw = r.json()
            self.ingest(raw, self.now_ms())
        except Exception as e:  # noqa: BLE001 - weather is decoration: never worth a crash
            log.warning("weather fetch failed: %s", e)
            return False
        self._save()
        c = self.snapshot["current"]
        log.info("weather %s: %s°, %s", self.snapshot["city"], c["temp"], c["text"])
        return True

    def ingest(self, raw: dict, updated: int) -> dict:
        """Builds the snapshot from an Open-Meteo answer (pure: no I/O, so tests feed it directly)."""
        cur, daily = raw.get("current") or {}, raw.get("daily") or {}
        if "temperature_2m" not in cur or not daily.get("time"):
            raise ValueError("unexpected Open-Meteo answer")
        now = datetime.fromtimestamp(self.now_ms() / 1000, self.tz)
        days = list(daily["time"])
        today_s = now.date().isoformat()
        ti = days.index(today_s) if today_s in days else min(1, len(days) - 1)

        def day(i: int) -> dict | None:
            if not 0 <= i < len(days):
                return None
            return {
                "min": _num(_col(daily, "temperature_2m_min", i), None),
                "max": _num(_col(daily, "temperature_2m_max", i), None),
                "precip_prob": _num(_col(daily, "precipitation_probability_max", i)),
                "precip_sum": _num(_col(daily, "precipitation_sum", i)),
                "snow_sum": _num(_col(daily, "snowfall_sum", i)),
                "gust": _num(_col(daily, "wind_gusts_10m_max", i)),
                "code": int(_num(_col(daily, "weather_code", i))),
                "rise": _col(daily, "sunrise", i), "set": _col(daily, "sunset", i),
            }

        today, yesterday, tomorrow = day(ti), day(ti - 1), day(ti + 1)

        code = int(_num(cur.get("weather_code")))
        kind, _, text = wmo(code)
        # Open-Meteo's current precipitation is the sum over the last `interval` seconds: scale it to mm/h
        per_hour = 3600.0 / max(60.0, _num(cur.get("interval"), 900.0))
        precip = _num(cur.get("precipitation")) * per_hour
        if kind in ("rain", "snow") and (_num(cur.get("rain")) + _num(cur.get("showers"))) > 0 \
                and _num(cur.get("snowfall")) > 0:
            kind, text = "sleet", "мокрий сніг"     # rain and snow at once
        current = {
            "temp": _r(_num(cur.get("temperature_2m"))),
            "feels": _r(_num(cur.get("apparent_temperature"), _num(cur.get("temperature_2m")))),
            "code": code, "kind": kind,
            "intensity": intensity(code, precip),
            "cloud": round(min(1.0, max(0.0, _num(cur.get("cloud_cover")) / 100.0)), 2),
            "wind": round(_num(cur.get("wind_speed_10m")), 1),
            "gust": round(_num(cur.get("wind_gusts_10m")), 1),
            "precip": round(precip, 2),
            "is_day": bool(_num(cur.get("is_day"), 1.0)),
            "snow_depth": _r(max(0.0, _num(cur.get("snow_depth"))), 2),   # metres of snow on the ground
            "text": text,
        }
        place = self.geo.place
        self.raw, self.updated = raw, updated
        self.tomorrow = self._day_view(tomorrow) if tomorrow else None
        self.snapshot = {
            "updated": updated,
            "city": place.city,
            "place": place.as_dict(),     # {city, lat, lon, tz, source: ip | config | cache | default}
            "current": current,
            "today": self._day_view(today),
            "sun": {"rise": self._ms(today.get("rise")), "set": self._ms(today.get("set"))},
            "morning": morning(today_s, today, yesterday, current, now.hour) if today_s in days else None,
        }
        return self.snapshot

    def _day_view(self, d: dict) -> dict:
        kind, _, text = wmo(d["code"])
        return {
            "min": _r(d["min"] if d["min"] is not None else 0.0),
            "max": _r(d["max"] if d["max"] is not None else 0.0),
            "precip_prob": int(round(d["precip_prob"])),
            "code": d["code"], "kind": kind, "text": text,
        }

    def _ms(self, local_iso: str | None) -> int | None:
        """Open-Meteo gives local times without an offset ("2026-12-17T07:52"): they are TIMEZONE time."""
        if not local_iso:
            return None
        try:
            return int(datetime.fromisoformat(local_iso).replace(tzinfo=self.tz).timestamp() * 1000)
        except ValueError:
            return None

    # -- what others read

    def payload(self) -> dict | None:
        """The snapshot for the TV / REST, stamped with the server clock and the home's time zone (the TV keeps
        that zone's time by them)."""
        if not self.snapshot:
            return None
        return {"server_time": self.now_ms(), "tz": self.s.timezone, **self.snapshot}

    def context_line(self) -> str:
        """One short line for Claude; "" without data."""
        if not self.snapshot:
            return ""
        c, t = self.snapshot["current"], self.snapshot["today"]
        parts = [f"Погода вдома ({self.snapshot['city']}) зараз: {_short(c['temp'])}"]
        if abs(c["feels"] - c["temp"]) >= 2:
            parts.append(f"відчувається як {_short(c['feels'])}")
        parts += [c["text"], f"вітер {round(c['wind'])} м/с"]
        if c.get("snow_depth", 0) > 0.02:
            parts.append(f"сніговий покрив {round(c['snow_depth'] * 100)} см")
        line = ", ".join(parts) + f". Сьогодні від {_short(t['min'])} до {_short(t['max'])}, {t['text']}"
        line += f", ймовірність опадів {t['precip_prob']}%." if t["precip_prob"] else "."
        if self.tomorrow:
            tm = self.tomorrow
            line += f" Завтра від {_short(tm['min'])} до {_short(tm['max'])}, {tm['text']}"
            line += f", опади {tm['precip_prob']}%." if tm["precip_prob"] else "."
        sun = self.snapshot["sun"]
        if sun["rise"] and sun["set"]:
            rise = datetime.fromtimestamp(sun["rise"] / 1000, self.tz)
            sset = datetime.fromtimestamp(sun["set"] / 1000, self.tz)
            line += f" Схід {rise:%H:%M}, захід {sset:%H:%M}."
        age_min = (self.now_ms() - self.updated) / 60000
        if age_min > 150:
            line += f" (дані на {datetime.fromtimestamp(self.updated / 1000, self.tz):%H:%M})"
        return line

    # -- persistence: a restart shows the weather at once instead of a blank sky

    def _save(self) -> None:
        if not self.file or not self.raw:
            return
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"updated": self.updated, "raw": self.raw}, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.file)
        except OSError as e:
            log.warning("weather not saved: %s", e)

    def _load(self) -> None:
        if not self.file:
            return
        try:
            saved = json.loads(self.file.read_text(encoding="utf-8"))
            updated = int(saved["updated"])
            if self.now_ms() - updated > FILE_MAX_AGE_MS:
                return
            self.ingest(saved["raw"], updated)
        except FileNotFoundError:
            pass
        except Exception as e:  # noqa: BLE001 - a broken file just means "no data yet"
            log.warning("saved weather unreadable: %s", e)
