"""Bridge to the voice service (speech-to-text + speaker recognition) and who-is-speaking bookkeeping."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field

import httpx

log = logging.getLogger("zhuzhyk.voice")


class VoiceUnavailable(Exception):
    pass


@dataclass
class WhoSpeaks:
    """What the backend knows about the speaker of this turn; turned into a line of the context note."""

    has_voice: bool                   # the turn came from the microphone through our STT (voice print available)
    name: str | None = None           # recognized enrolled voice
    score: float = 0.0
    known: list[str] = field(default_factory=list)
    owner: str = ""                   # OWNER_NAME ("" = no special owner)
    owner_enrolled: bool = False
    # getting to know an unrecognized voice in this conversation
    heard: int = 0                    # its utterances collected so far
    needed: int = 3                   # minimum before the voice can be tied to a name
    pending_name: str | None = None   # the name it gave, if any
    just_enrolled: str | None = None  # a voice that was tied to a name right now
    maybe: str | None = None          # not recognized for sure, but closest to this known voice
    facts: list[str] = field(default_factory=list)   # what ZHUZHYK remembers about the (recognized) speaker
    name_conflict: str | None = None  # the unfamiliar voice gave a name that belongs to another voice
    last_seen: str = ""               # "вчора", "3 год тому": set when they have not talked for a while
    recent: list[str] = field(default_factory=list)  # how that last talk ended
    matched_name: str | None = None   # direct voice match only, before conversation continuity or enrolment
    household_turn: bool = False      # skip general memory for addressed notes and item locations

    def note(self) -> str:
        known = ", ".join(self.known) if self.known else "поки жодного"
        if self.just_enrolled:
            who = f"Хто говорить: {self.just_enrolled} — щойно запам'ятав цей голос, відтепер упізнаватимеш краще."
        elif not self.has_voice:
            who = "Хто говорить: невідомо (текст без голосу, голос не перевірити)."
        elif self.name:
            who = f"Хто говорить: {self.name} (голос упізнано)."
        elif self.maybe:
            who = (f"Хто говорить: схоже на голос {self.maybe}, але не напевно (мікрофон далеко). "
                   f"Можна легенько перепитати, чи це {self.maybe}; якщо підтвердить — remember_voice: {self.maybe}.")
        else:
            name = f"назвалося: {self.pending_name}" if self.pending_name else "ім'я ще не знаєш"
            left = max(0, self.needed - self.heard)
            more = f"щоб запам'ятати голос, почуй ще {left} фраз(и)" if left else "фраз уже досить"
            who = f"Хто говорить: незнайомий голос (знайомство: {name}; {more})."
            if self.name_conflict:
                who += (f" Цей голос назвався {self.name_conflict}, але він зовсім не схожий на вже знайомий голос"
                        f" {self.name_conflict}: якщо це інша людина з таким ім'ям, грайливо попроси, як ще її звати"
                        f" (пестливо чи з прізвищем), і пиши в remember_voice саме це ім'я.")
        if not self.owner:      # no OWNER_NAME: nobody's voice is special
            owner = ""
        elif self.owner_enrolled:
            owner = f"Голос {self.owner} вже записаний: перезаписати його може тільки {self.owner}."
        else:
            owner = f"Голос {self.owner} ще не записаний."
        person = self.just_enrolled or self.name
        if person:
            mem = "; ".join(f"«{f}»" for f in self.facts) if self.facts else "поки нічого — знайомтеся ближче"
            owner += f" Що ти пам'ятаєш про {person} (дата в дужках — коли дізнався): {mem}."
            if self.last_seen:
                owner += f" Востаннє ви говорили {self.last_seen}."
                if self.recent:
                    owner += " Кінець тієї розмови: " + " | ".join(self.recent) + "."
        return f"{who} Знайомі голоси: {known}. {owner.strip()}".rstrip()


@dataclass
class Utterance:
    name: str | None
    score: float
    at: float
    speech: float = 0.0               # seconds of actual speech
    best: str | None = None           # closest known voice, even below the threshold
    used: bool = False


class Voice:
    """Talks to the voice service and remembers recent utterances so a later WS turn can say whose voice it was."""

    def __init__(self, base_url: str, owner: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.owner = owner
        self._http = httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=3.0)) if self.base_url else None
        self._utterances: dict[str, Utterance] = {}
        self._known: list[str] = []
        self._known_at = 0.0

    @property
    def enabled(self) -> bool:
        return self._http is not None

    async def close(self) -> None:
        if self._http:
            await self._http.aclose()

    async def transcribe(self, wav: bytes, lang: str, mode: str = "") -> dict:
        if not self._http:
            raise VoiceUnavailable("VOICE_URL is not set")
        try:
            r = await self._http.post(f"{self.base_url}/transcribe", params={"lang": lang, "mode": mode}, content=wav,
                                      headers={"Content-Type": "audio/wav"})
        except httpx.HTTPError as e:
            raise VoiceUnavailable(str(e)) from e
        if r.status_code >= 500:
            raise VoiceUnavailable(f"voice service HTTP {r.status_code}")
        r.raise_for_status()
        data = r.json()
        uid = data.get("utterance_id")
        if uid:
            sp = data.get("speaker") or {}
            self._remember(uid, Utterance(sp.get("name"), float(sp.get("score") or 0.0), time.time(),
                                          float(data.get("speech") or data.get("duration") or 0.0), sp.get("best")))
        return data

    def _remember(self, uid: str, u: Utterance) -> None:
        self._utterances[uid] = u
        cutoff = time.time() - 600
        for k in [k for k, v in self._utterances.items() if v.at < cutoff]:
            del self._utterances[k]

    def utterance(self, uid: str | None) -> Utterance | None:
        return self._utterances.get(uid or "")

    async def known_voices(self, fresh: bool = False) -> list[str]:
        if not self._http:
            return []
        if not fresh and time.time() - self._known_at < 30:
            return self._known
        try:
            r = await self._http.get(f"{self.base_url}/voices", timeout=3.0)
            r.raise_for_status()
            self._known = [v["name"] for v in r.json()]
            self._known_at = time.time()
        except httpx.HTTPError as e:
            log.warning("cannot list voices: %s", e)
        return self._known

    async def who(self, uid: str | None) -> WhoSpeaks:
        known = await self.known_voices()
        u = self.utterance(uid)
        matched = None
        if u and not u.used:
            u.used = True
            if u.name in known and 0 <= time.time() - u.at < 60:
                matched = u.name
        return WhoSpeaks(
            has_voice=u is not None, name=u.name if u else None, score=u.score if u else 0.0,
            known=known, owner=self.owner, owner_enrolled=bool(self.owner) and self.owner in known,
            matched_name=matched,
        )

    async def enroll(self, name: str, uids: list[str]) -> int:
        if not self._http or not uids:
            return 0
        try:
            r = await self._http.post(f"{self.base_url}/voices/enroll", json={"name": name, "utterance_ids": uids})
        except httpx.HTTPError as e:
            log.warning("enroll failed: %s", e)
            return 0
        if r.status_code != 200:
            log.warning("enroll '%s' rejected: HTTP %s", name, r.status_code)
            return 0
        self._known_at = 0.0
        return int(r.json().get("samples", 0))
