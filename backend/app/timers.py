"""Named household countdowns. The TV rings against the same NTP clock as the alarm."""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, Field, TypeAdapter

from .memory import clean

log = logging.getLogger("zhuzhyk.timers")
MAX_TIMERS = 6
GRACE_MS = 5 * 60_000

TOOL = {
    "name": "manage_timers",
    "description": "Start, list or cancel named household countdowns. Start all requested timers in one call, "
                   "each with a short name and a duration in whole seconds (1 to 86400). Up to six timers. "
                   "Cancel by exact names from list. For list omit items. Returns names and seconds left. "
                   "Use set_alarm for waking someone up.",
    "input_schema": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["start", "list", "cancel"]},
            "items": {"type": "array", "items": {
                "type": "object",
                "properties": {"name": {"type": "string"}, "seconds": {"type": "integer"}},
                "required": ["name"],
                "additionalProperties": False,
            }},
        },
        "required": ["action"],
        "additionalProperties": False,
    },
}


class Timer(BaseModel):
    id: str = Field(default_factory=lambda: uuid4().hex)
    name: str = Field(min_length=1, max_length=40)
    at: int


class Timers:
    def __init__(self, path: Path | None, clock: Callable[[], int], notify: Callable[[dict], Awaitable[None]]):
        self.path = path
        self.now_ms = clock
        self.notify = notify
        self.lock = asyncio.Lock()
        self.items: list[Timer] = []
        self.readable = True
        if path and path.is_file():
            try:
                self.items = TypeAdapter(list[Timer]).validate_json(path.read_bytes())
            except (OSError, ValueError):
                self.readable = False
                log.error("timer file unreadable, keeping it for recovery")

    def payload(self) -> dict:
        now = self.now_ms()
        return {"server_time": now, "items": [t.model_dump() for t in self.items if t.at >= now - GRACE_MS]}

    def _change(self, action: str, items: list, now: int) -> list[Timer]:
        if action not in ("start", "cancel") or not isinstance(items, list) or not 1 <= len(items) <= MAX_TIMERS:
            raise ValueError("Specify start or cancel and one to six named timers.")
        # Validate a batch on a copy. A bad second timer must not leave the first one running.
        timers = {t.name.casefold(): t for t in self.items if t.at >= now - GRACE_MS}
        for item in items:
            if not isinstance(item, dict) or not isinstance(item.get("name"), str):
                raise ValueError("Each timer needs a name.")
            name = clean(item["name"], 41)
            if not 1 <= len(name) <= 40:
                raise ValueError("Use a name of 1 to 40 characters.")
            key = name.casefold()
            if action == "cancel":
                if key not in timers:
                    raise ValueError(f"No such timer: {name}. List timers to check names.")
                del timers[key]
                continue
            seconds = item.get("seconds")
            if type(seconds) is not int or not 1 <= seconds <= 86400:
                raise ValueError("Duration must be 1 to 86400 whole seconds.")
            if key in timers and timers[key].at > now:
                raise ValueError(f"Timer {name} already exists. Ask for another name.")
            timers[key] = Timer(name=name, at=now + seconds * 1000)
        if len(timers) > MAX_TIMERS:
            raise ValueError("At most six timers at once.")
        return sorted(timers.values(), key=lambda t: t.at)

    async def _commit(self, timers: list[Timer]) -> None:
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps([t.model_dump() for t in timers], ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.path)
        self.items = timers
        await self.notify(self.payload())

    async def run(self, args: dict) -> str:
        if not self.readable:
            return "Timer storage unavailable."
        async with self.lock:
            action = args.get("action")
            if action != "list":
                try:
                    await self._commit(self._change(action, args.get("items"), self.now_ms()))
                except ValueError as e:
                    return f"No changes: {e}"
                except OSError:
                    log.exception("cannot save timers")
                    return "No changes: timer storage unavailable."
            now = self.now_ms()
            active = [{"name": t.name, "seconds_left": (t.at - now + 999) // 1000}
                      for t in self.items if t.at > now]
            return json.dumps({"ok": True, "active": active}, ensure_ascii=False)

    async def done(self, ids: object) -> None:
        """A late acknowledgement must never cancel a new timer with the same name."""
        if not isinstance(ids, list) or len(ids) > MAX_TIMERS or not all(isinstance(i, str) for i in ids):
            return
        async with self.lock:
            now = self.now_ms()
            keep = [t for t in self.items if t.id not in ids or t.at > now]
            if len(keep) != len(self.items):
                try:
                    await self._commit(keep)
                except OSError:
                    log.exception("cannot clear completed timers")
