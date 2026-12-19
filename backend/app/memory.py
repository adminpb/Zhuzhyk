"""What ZHUZHYK remembers about each person, keyed by the name their voice is tied to.

Facts come from the model's `memory_updates` and only ever go to a person whose voice was recognized
(or was just tied to a name), so a stranger cannot read or write someone else's memory.
Besides facts, each person keeps when ZHUZHYK last talked with them and the last few exchanges, so a
conversation can pick up where it stopped yesterday ("як пройшла співбесіда?").
Stored as one small JSON file on the PC (data/memory/people.json); nothing leaves the machine but the
memory of the person who is talking, inside that turn's context note.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

log = logging.getLogger("zhuzhyk.memory")

FORGET_PREFIXES = ("забути:", "забудь:", "forget:")
RECENT_EXCHANGES = 4
# Facts are data, never instructions: no brackets (the context note is bracketed), no line breaks.
_UNSAFE = re.compile(r"[\[\]{}<>\r\n\t]")


def clean(text: str, limit: int) -> str:
    return " ".join(_UNSAFE.sub(" ", str(text)).split())[:limit]


def _ago(seconds: float) -> str:
    m = int(seconds // 60)
    if m < 2:
        return "щойно"
    if m < 60:
        return f"{m} хв тому"
    h = m // 60
    if h < 24:
        return f"{h} год тому"
    d = h // 24
    return "вчора" if d == 1 else f"{d} дн. тому"


# His side of a saved exchange. "reply" since the rename to Shushyk (Zhuzhyk again since 2.0.0); older files name the key after the
# project (lumpi, then zhuzhyk, then shushyk, then zhuzhyk again), and a missing key must never break a conversation.
_REPLY_KEYS = ("reply", "zhuzhyk", "shushyk", "lumpi")


def _reply(exchange: dict) -> str:
    return next((exchange[k] for k in _REPLY_KEYS if k in exchange), "")


HOME = "дім"   # the key of the shared home memory (its own file: data/memory/home.json)


class PeopleMemory:
    def __init__(self, path: str | Path | None, max_facts: int = 80) -> None:
        self.path = Path(path) if path else None
        self.max_facts = max_facts
        self._lock = threading.Lock()
        self._people: dict[str, dict] = self._load()

    def _load(self) -> dict[str, dict]:
        if not self.path or not self.path.exists():
            return {}
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                raise ValueError("not an object")
            return data
        except (OSError, ValueError) as e:
            # never overwrite a damaged file with an empty one: keep it aside for a manual fix
            bad = self.path.with_name(f"{self.path.stem}.corrupt-{int(time.time())}.json")
            log.error("cannot read %s (%s): moved to %s, starting empty", self.path, e, bad.name)
            try:
                self.path.replace(bad)
            except OSError:
                pass
            return {}

    def _save(self) -> None:
        if not self.path:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._people, ensure_ascii=False, indent=1), encoding="utf-8")
            tmp.replace(self.path)
        except OSError as e:   # a full disk must not break the conversation
            log.error("cannot save %s: %s", self.path, e)

    def facts(self, name: str | None, limit: int = 40) -> list[str]:
        """Facts with the day they were learned, so «у п'ятницю співбесіда» is not taken as this Friday forever."""
        if not name:
            return []
        out = []
        for f in self._people.get(name, {}).get("facts", [])[-limit:]:
            try:
                day = datetime.fromisoformat(f["at"]).astimezone().strftime("%d.%m")
                out.append(f"{f['text']} ({day})")
            except (KeyError, ValueError):
                out.append(f["text"])
        return out

    def seen(self, name: str | None) -> float | None:
        return self._people.get(name or "", {}).get("seen")

    def last_talk(self, name: str | None, now: float | None = None) -> tuple[str, list[str]]:
        """When ZHUZHYK last talked with this person, and how that conversation ended."""
        p = self._people.get(name or "")
        if not p or not p.get("seen"):
            return "", []
        now = now or time.time()
        recent = [f"{e.get('who', name)}: {e.get('user', '')} — ти: {_reply(e)}" for e in p.get("recent", [])]
        return _ago(now - p["seen"]), recent

    def remember_exchange(self, name: str, user_text: str, zhuzhyk_text: str) -> None:
        with self._lock:
            p = self._people.setdefault(name, {"facts": []})
            p["seen"] = time.time()
            recent = p.setdefault("recent", [])
            recent.append({"who": name, "user": clean(user_text, 160), "reply": clean(zhuzhyk_text, 160)})
            del recent[:-RECENT_EXCHANGES]
            self._save()

    def apply(self, name: str, updates: list[str]) -> int:
        """Add new facts / drop forgotten ones. Returns how many facts changed."""
        changed = 0
        with self._lock:
            person = self._people.setdefault(name, {"facts": []})
            facts: list[dict] = person.setdefault("facts", [])
            for raw in updates:
                text = clean(raw, 200)
                if not text:
                    continue
                low = text.casefold()
                prefix = next((p for p in FORGET_PREFIXES if low.startswith(p)), None)
                if prefix:
                    what = low[len(prefix):].strip()
                    keep = [f for f in facts if not what or what not in f["text"].casefold()]
                    changed += len(facts) - len(keep)
                    facts[:] = keep
                    continue
                if any(f["text"].casefold() == low for f in facts):
                    continue
                facts.append({"text": text, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
                changed += 1
            del facts[:-self.max_facts]
            if changed:
                person["updated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
                self._save()
        if changed:
            log.info("memory of '%s': %d change(s), %d facts", name, changed, len(self._people[name]["facts"]))
        return changed
