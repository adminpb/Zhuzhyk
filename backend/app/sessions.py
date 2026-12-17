"""Short-term conversation memory, in process.

Stage 5 moves this to Redis (short-term) and PostgreSQL (long-term).
"""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass, field
from typing import Any


@dataclass
class Session:
    id: str
    language: str
    history: list[dict[str, Any]] = field(default_factory=list)
    # getting to know an unrecognized voice: its utterances so far, and the name it gave
    pending_voice: list[tuple[str, float]] = field(default_factory=list)   # (utterance_id, speech seconds)
    pending_name: str | None = None
    pending_at: float = 0.0            # when the unfamiliar voice was last heard
    name_conflict: str | None = None   # it gave a name that already belongs to a different voice
    just_enrolled: str | None = None   # tied to a name after the last reply: told to the model on the next turn
    voice_name: str | None = None      # whose voice the last turn was, and when: the same person usually keeps talking
    voice_at: float = 0.0
    pending_facts: list[str] = field(default_factory=list)   # learned about a voice not yet tied to a name
    created: float = field(default_factory=time.time)
    touched: float = field(default_factory=time.time)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock, repr=False, compare=False)


class SessionStore:
    def __init__(self, max_turns: int, ttl_seconds: int, default_language: str) -> None:
        self._sessions: dict[str, Session] = {}
        self._max_messages = max_turns * 2
        self._ttl = ttl_seconds
        self._default_language = default_language

    def get_or_create(self, session_id: str | None) -> Session:
        self._expire()
        s = self._sessions.get(session_id or "")
        if s is None:
            s = Session(id=uuid.uuid4().hex, language=self._default_language)
            self._sessions[s.id] = s
        s.touched = time.time()
        return s

    def get(self, session_id: str) -> Session | None:
        return self._sessions.get(session_id)

    def append_turn(self, s: Session, user_text: str, assistant_json: str) -> None:
        s.history.append({"role": "user", "content": user_text})
        s.history.append({"role": "assistant", "content": assistant_json})
        if len(s.history) > self._max_messages:
            # Drop whole pairs from the front so the history always starts with a user turn.
            del s.history[: len(s.history) - self._max_messages]

    def _expire(self) -> None:
        cutoff = time.time() - self._ttl
        for sid in [k for k, v in self._sessions.items() if v.touched < cutoff]:
            del self._sessions[sid]
