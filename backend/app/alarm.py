"""The alarm clock: «Жужику, розбуди мене завтра о сьомій».

Claude sets it through the reply (command set_alarm + alarm_time + alarm_message), this service keeps it
(one alarm at a time, saved to a file so a restart forgets nothing) and the TV gets it as `alarm.update`:
it shows the time next to the clock and wakes the person, then reports `alarm.done`.

All times come from the NTP-corrected clock (app/ntp.py); HH:MM is the home's local time (TIMEZONE).
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, time as dtime, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .config import Settings
from .contract import clip_alarm_message, normalize_hhmm

log = logging.getLogger("zhuzhyk.alarm")

EXPIRE_MS = 2 * 3600 * 1000    # an alarm this long past its time is over, whether or not the TV said so


def next_occurrence(hhmm: str, now_ms: int, tz: ZoneInfo) -> int:
    """Epoch ms of the next HH:MM in `tz` strictly after now: today if still ahead, else tomorrow."""
    t = normalize_hhmm(hhmm)
    if not t:
        raise ValueError(f"not a clock time: {hhmm!r}")
    h, m = map(int, t.split(":"))
    now = datetime.fromtimestamp(now_ms / 1000, tz)
    day = now.date()
    for _ in range(3):
        at = datetime.combine(day, dtime(h, m), tzinfo=tz)
        at_ms = int(at.timestamp() * 1000)
        if at_ms > now_ms:
            return at_ms
        day += timedelta(days=1)
    raise ValueError("no next occurrence")      # unreachable: a day later is always ahead


def default_message(hhmm: str) -> str:
    h = int(hhmm[:2]) if hhmm else 7
    if 4 <= h < 12:
        return "Доброго ранку! Час вставати, соню!"
    return "Гей, прокидайся! Час вставати!"


class Alarm:
    def __init__(self, settings: Settings, clock: Callable[[], int] | None = None) -> None:
        self.file = Path(settings.alarm_file) if settings.alarm_file else None
        try:
            self.tz = ZoneInfo(settings.timezone)
        except ZoneInfoNotFoundError:
            self.tz = ZoneInfo("Europe/Kyiv")
        self.now_ms: Callable[[], int] = clock or (lambda: int(time.time() * 1000))
        self.at: int | None = None
        self.time = ""
        self.message = ""
        self.who = ""
        self._load()

    # -- changes

    def set_local(self, at: int | None, who: str = "") -> bool:
        """Set an exact deadline or cancel. Do not confirm unpersisted local commands."""
        before = self.at, self.time, self.message, self.who
        self.at = at
        self.time = datetime.fromtimestamp(at / 1000, self.tz).strftime("%H:%M") if at is not None else ""
        self.message = default_message(self.time) if self.time else ""
        self.who = who[:40] if self.time else ""
        if self._save():
            return True
        self.at, self.time, self.message, self.who = before
        return False

    def set(self, hhmm: str, message: str = "", who: str = "") -> dict:
        """Sets (or replaces) the alarm; ValueError for a time that is not HH:MM."""
        t = normalize_hhmm(hhmm)
        if not t:
            raise ValueError(f"not a clock time: {hhmm!r}")
        self.at = next_occurrence(t, self.now_ms(), self.tz)
        self.time = t
        self.message = clip_alarm_message(message) or default_message(t)
        self.who = " ".join(str(who or "").split())[:40]
        self._save()
        log.info("alarm set for %s (%s), by %s", t, self._day_word(), self.who or "?")
        return self.payload()

    def snooze(self, at: object, minutes: object) -> bool:
        """Move only the alarm that is ringing, keeping seconds across midnight and DST."""
        now = self.now_ms()
        if self.at is None or at != self.at or not -1000 <= now - self.at <= EXPIRE_MS:
            return False
        if type(minutes) is not int or not 1 <= minutes <= 60:
            return False
        before = self.at, self.time, self.message
        self.at = now + minutes * 60_000
        self.time = datetime.fromtimestamp(self.at / 1000, self.tz).strftime("%H:%M")
        self.message = "Час дрімоти минув. Прокидайся, соню!"
        if not self._save():
            self.at, self.time, self.message = before
            return False
        return True

    def cancel(self) -> bool:
        """Clears the alarm; True if there was one."""
        was = self.at is not None
        self._clear()
        if was:
            log.info("alarm cancelled")
        return was

    def done(self, at: object) -> bool:
        """The TV woke the person for the alarm at `at` (epoch ms): clear it if it is still that alarm."""
        try:
            at_ms = int(at)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return False
        if self.at is None or at_ms != self.at:
            return False
        self._clear()
        log.info("alarm done")
        return True

    def _clear(self) -> None:
        self.at, self.time, self.message, self.who = None, "", "", ""
        self._save()

    def _expire(self) -> None:
        if self.at is not None and self.now_ms() - self.at > EXPIRE_MS:
            log.info("alarm for %s expired", self.time)
            self._clear()

    # -- what others read

    def payload(self) -> dict:
        self._expire()
        return {"at": self.at, "time": self.time, "message": self.message, "who": self.who,
                "server_time": self.now_ms()}

    def _day_word(self) -> str:
        if self.at is None:
            return ""
        now = datetime.fromtimestamp(self.now_ms() / 1000, self.tz).date()
        day = datetime.fromtimestamp(self.at / 1000, self.tz).date()
        return {0: "сьогодні", 1: "завтра"}.get((day - now).days, day.strftime("%d.%m"))

    def context_line(self) -> str:
        """One line for Claude, only while an alarm is set ("" otherwise: saves tokens)."""
        self._expire()
        if self.at is None:
            return ""
        if self.at <= self.now_ms():
            return f"Будильник: на {self.time} (сьогодні, час уже настав)."
        return f"Будильник: стоїть на {self.time} ({self._day_word()})."

    # -- persistence

    def _save(self) -> bool:
        if not self.file:
            return True
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"at": self.at, "time": self.time, "message": self.message, "who": self.who},
                                      ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.file)
            return True
        except OSError as e:
            log.warning("alarm not saved: %s", e)
            return False

    def _load(self) -> None:
        if not self.file:
            return
        try:
            saved = json.loads(self.file.read_text(encoding="utf-8"))
            at, t = saved.get("at"), normalize_hhmm(saved.get("time"))
            if at is None or not t:
                return
            self.at, self.time = int(at), t
            self.message = clip_alarm_message(saved.get("message")) or default_message(t)
            self.who = str(saved.get("who") or "")[:40]
            self._expire()
        except FileNotFoundError:
            pass
        except Exception as e:  # noqa: BLE001 - a broken file just means "no alarm"
            log.warning("saved alarm unreadable: %s", e)
