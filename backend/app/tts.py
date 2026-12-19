"""SHUSHYK's voice: ElevenLabs text-to-speech, streamed to the TV as it is generated.

The TV asks POST /api/speak {text, lang, speed} and reads a framed binary stream:
    1 byte type + 4 bytes big-endian length + payload
    F  JSON {"rate": 24000}                    audio format (always first)
    A  raw PCM, signed 16-bit little-endian, mono
    T  JSON {"c": "chars", "s": [ms...], "e": [ms...]}   when each letter is spoken (from audio start)
    Z  (empty)                                 end of speech
The TV starts playing with the first audio and moves the lips by the letter timings.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import struct
import time
from pathlib import Path
from typing import AsyncIterator

import httpx

from .config import Settings

log = logging.getLogger("shushyk.tts")

API = "https://api.elevenlabs.io/v1"
CACHE_MAX_CHARS = 220      # only short phrases repeat (greetings, pranks, sleep talk): long answers are not cached
CACHE_MAX_FILES = 600


# Every character is paid for: what the ear does not need is not sent (emoji, markdown, links).
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")
_URL = re.compile(r"https?://\S+|www\.\S+")
_MARKUP = re.compile(r"[*_#`~|<>{}]")
# Audio tags the voice acts out instead of reading (laughs, whispers...): kept; any other [bracket] goes.
AUDIO_TAGS = {
    "laughs", "laughing", "chuckles", "giggles", "sighs", "whispers", "excited", "happy", "sad", "curious",
    "surprised", "gasps", "mischievously", "playfully", "softly", "sleepy", "yawns", "thoughtful", "shouting",
    "crying", "nervous", "proudly", "cheerfully", "thoughtfully", "warmly", "calmly", "tired", "quietly",
}
# How the voice sounds for each speaking_style: (stability, style). Steadier and plainer for everyday talk,
# livelier only where the moment is (a cartoon-bright voice in every reply sounds unnatural).
STYLE_VOICE = {
    "calm": (0.6, 0.15),
    "serious": (0.65, 0.1),
    "friendly": (0.5, 0.25),
    "playful": (0.4, 0.4),
    "excited": (0.32, 0.5),
}
STYLES_KEPT = 30


def _gist(text: str) -> str:
    """What identifies a reply on its way back from the TV (which may respell a word or two)."""
    return "".join(ch for ch in spoken(text).lower() if ch.isalpha())[:60]
_TAG = re.compile(r"\[([^\]\[]{0,40})\]")


def spoken(text: str) -> str:
    text = _URL.sub("", text)
    text = _EMOJI.sub("", text)
    text = _MARKUP.sub("", text)
    text = _TAG.sub(lambda m: f"[{m.group(1).strip().lower()}]" if m.group(1).strip().lower() in AUDIO_TAGS else "", text)
    text = text.replace("[", "").replace("]", "") if text.count("[") != text.count("]") else text
    return re.sub(r"\s+", " ", text).strip()


class TtsUnavailable(Exception):
    """No key / no voice / the service refused: the TV falls back to its own voice."""


def frame(kind: bytes, payload: bytes = b"") -> bytes:
    return kind + struct.pack(">I", len(payload)) + payload


class Speech:
    def __init__(self, settings: Settings):
        self.s = settings
        self.client = httpx.AsyncClient(timeout=httpx.Timeout(settings.tts_timeout_seconds, connect=4.0))
        self.cache = Path(settings.tts_cache_dir) if settings.tts_cache_dir else None
        # after "bad key / out of credits / too many requests" the TV's own voice speaks for a while,
        # instead of every phrase waiting for the same refusal
        self.blocked_until = 0.0
        self.blocked_why = ""
        self.usage_file = self.cache.parent / "usage.json" if self.cache else None
        self.usage = self._load_usage()
        self.account: dict = {}           # ElevenLabs subscription: tier, character_count, character_limit, reset
        self.account_at = 0.0
        self.styles: dict[str, str] = {}  # gist of a recent reply -> its speaking_style (the TV sends only the text)
        if self.cache:
            try:
                self.cache.mkdir(parents=True, exist_ok=True)
            except OSError as e:
                log.warning("tts cache off: %s", e)
                self.cache = None

    @property
    def voice_id(self) -> str:
        if self.s.tts_voice_id:
            return self.s.tts_voice_id
        if self.s.tts_voice_file:
            try:
                return json.loads(Path(self.s.tts_voice_file).read_text(encoding="utf-8")).get("voice_id", "")
            except (OSError, ValueError):
                return ""
        return ""

    def _voice_file(self) -> dict:
        try:
            return json.loads(Path(self.s.tts_voice_file).read_text(encoding="utf-8")) if self.s.tts_voice_file else {}
        except (OSError, ValueError):
            return {}

    @property
    def pitch(self) -> float:
        """How much higher the TV plays his voice (voice.json "pitch" wins over TTS_PITCH): 1.0 = as generated."""
        try:
            return max(0.8, min(1.4, float(self._voice_file().get("pitch", self.s.tts_pitch))))
        except (TypeError, ValueError):
            return 1.0

    @property
    def enabled(self) -> bool:
        return bool(self.s.elevenlabs_api_key and self.voice_id)

    async def close(self) -> None:
        await self.client.aclose()

    def note_style(self, text: str, style: str) -> None:
        """The brain chose a tone for this reply: the voice will follow it when the TV asks for the text."""
        self.styles[_gist(text)] = style
        while len(self.styles) > STYLES_KEPT:
            self.styles.pop(next(iter(self.styles)))

    def tone(self, text: str) -> tuple[float, float]:
        """(stability, style) for this text: by its reply's speaking_style, else the configured defaults."""
        style = self.styles.get(_gist(text))
        return STYLE_VOICE.get(style, (self.s.tts_stability, self.s.tts_style))

    def _key(self, text: str, speed: float, voice: str, tone: tuple[float, float]) -> str:
        raw = f"{self.s.tts_model}|{voice}|{speed:.2f}|{tone[0]}|{tone[1]}|{text}"
        return hashlib.sha1(raw.encode("utf-8")).hexdigest()

    async def speak(self, text: str, lang: str = "uk", speed: float = 1.0) -> AsyncIterator[bytes]:
        """Opens the stream and returns an iterator of frames. Raises TtsUnavailable before the first byte."""
        voice = self.voice_id
        if not (self.s.elevenlabs_api_key and voice):
            raise TtsUnavailable("no ElevenLabs key or voice")
        if time.monotonic() < self.blocked_until:
            raise TtsUnavailable(f"paused: {self.blocked_why}")
        text = spoken(text)[:2000]
        if not text:
            raise TtsUnavailable("empty text")
        speed = max(0.7, min(1.2, speed))
        tone = self.tone(text)
        key = self._key(text, speed, voice, tone)
        cached = self.cache / f"{key}.lts" if self.cache and len(text) <= CACHE_MAX_CHARS else None
        if cached and cached.exists():
            data = cached.read_bytes()
            log.info("tts cache hit (%d chars)", len(text))

            async def replay() -> AsyncIterator[bytes]:
                yield data
            return replay()

        limit = self.s.tts_monthly_char_limit
        if limit and self.usage.get(self._month(), 0) + len(text) > limit:
            raise TtsUnavailable(f"monthly limit of {limit} characters reached")
        upstream, rate, model = await self._open(text, lang, speed, voice, tone)
        self._count(len(text))
        return self._relay(upstream, rate, model, text, cached)

    async def _open(self, text: str, lang: str, speed: float, voice: str, tone: tuple[float, float]):
        attempts = [(self.s.tts_model, self.s.tts_sample_rate)]
        if self.s.tts_fallback_model and self.s.tts_fallback_model != self.s.tts_model:
            attempts.append((self.s.tts_fallback_model, self.s.tts_sample_rate))
        if self.s.tts_sample_rate != 16000:
            attempts.append((self.s.tts_model, 16000))      # a plan that does not allow this PCM rate
        last = ""
        for model, rate in attempts:
            body = {
                "text": text,
                "model_id": model,
                "voice_settings": {
                    "stability": tone[0],
                    "similarity_boost": self.s.tts_similarity,
                    "style": tone[1],
                    "use_speaker_boost": True,
                    "speed": speed,
                },
            }
            if lang and not model.startswith("eleven_multilingual"):
                body["language_code"] = lang
            req = self.client.build_request(
                "POST", f"{API}/text-to-speech/{voice}/stream/with-timestamps",
                params={"output_format": f"pcm_{rate}"},
                headers={"xi-api-key": self.s.elevenlabs_api_key, "Content-Type": "application/json"},
                json=body,
            )
            try:
                resp = await self.client.send(req, stream=True)
            except httpx.HTTPError as e:
                raise TtsUnavailable(f"ElevenLabs unreachable: {e}") from e
            if resp.status_code == 200:
                return resp, rate, model
            detail = (await resp.aread())[:300].decode("utf-8", "replace")
            await resp.aclose()
            last = f"HTTP {resp.status_code} {detail}"
            log.warning("tts %s @%d refused: %s", model, rate, last)
            if resp.status_code in (401, 402, 429) or resp.status_code >= 500:
                # key, credits, rate or outage: another model will not help; stop asking for a while
                pause = 60 if resp.status_code == 429 or resp.status_code >= 500 else 900
                self.blocked_until = time.monotonic() + pause
                self.blocked_why = last[:160]
                break
        raise TtsUnavailable(last or "refused")

    async def _relay(self, resp: httpx.Response, rate: int, model: str, text: str, cached: Path | None):
        t0 = time.monotonic()
        out: list[bytes] = []
        complete = False
        audio_bytes = 0
        last_end = 0.0

        def emit(b: bytes) -> bytes:
            if cached:
                out.append(b)
            return b

        try:
            yield emit(frame(b"F", json.dumps({"rate": rate}).encode()))
            async for line in resp.aiter_lines():
                line = line.strip()
                if not line:
                    continue
                try:
                    chunk = json.loads(line)
                except ValueError:
                    continue
                before = audio_bytes / (2 * rate)        # seconds of audio already sent
                b64 = chunk.get("audio_base64")
                pcm = base64.b64decode(b64) if b64 else b""
                al = chunk.get("alignment")
                if al and al.get("characters"):
                    starts = al.get("character_start_times_seconds") or []
                    ends = al.get("character_end_times_seconds") or []
                    # timings are either from the start of the whole audio or of this chunk: tell them apart
                    off = before if starts and starts[0] + 0.05 < last_end else 0.0
                    if ends:
                        last_end = max(last_end, ends[-1] + off)
                    payload = {
                        "c": "".join(al["characters"]),
                        "s": [round((x + off) * 1000) for x in starts],
                        "e": [round((x + off) * 1000) for x in ends],
                    }
                    # timings go out BEFORE their audio: the lips must know a word before the speaker says it
                    yield emit(frame(b"T", json.dumps(payload, ensure_ascii=False).encode("utf-8")))
                if pcm:
                    audio_bytes += len(pcm)
                    yield emit(frame(b"A", pcm))
            yield emit(frame(b"Z"))
            complete = True
            log.info("tts %s: %d chars → %.1f s audio in %.1f s", model, len(text), audio_bytes / (2 * rate),
                     time.monotonic() - t0)
        except httpx.HTTPError as e:
            log.warning("tts stream broke: %s", e)
        finally:
            await resp.aclose()
            if complete and cached:
                self._store(cached, b"".join(out))

    @staticmethod
    def _month() -> str:
        return time.strftime("%Y-%m")

    def _load_usage(self) -> dict:
        try:
            return json.loads(self.usage_file.read_text(encoding="utf-8")) if self.usage_file else {}
        except (OSError, ValueError):
            return {}

    def _count(self, chars: int) -> None:
        """Characters sent this month (what ElevenLabs bills, before the model's per-character rate)."""
        m = self._month()
        self.usage[m] = self.usage.get(m, 0) + chars
        if self.usage_file:
            try:
                self.usage_file.write_text(json.dumps(self.usage), encoding="utf-8")
            except OSError:
                pass

    async def refresh_account(self, max_age: float = 300.0) -> dict:
        """The real ElevenLabs balance (needs the key's user_read permission); cached for a few minutes."""
        if not self.s.elevenlabs_api_key or time.monotonic() - self.account_at < max_age:
            return self.account
        self.account_at = time.monotonic()
        try:
            r = await self.client.get(f"{API}/user/subscription", headers={"xi-api-key": self.s.elevenlabs_api_key})
            if r.status_code == 200:
                j = r.json()
                self.account = {k: j.get(k) for k in ("tier", "character_count", "character_limit",
                                                      "next_character_count_reset_unix", "status", "currency")}
                self.account["price_usd"] = ((j.get("next_invoice") or {}).get("amount_due_cents") or 0) / 100
            else:
                log.info("ElevenLabs balance not readable: HTTP %s", r.status_code)
        except httpx.HTTPError as e:
            log.info("ElevenLabs balance not readable: %s", e)
        return self.account

    def stats(self) -> dict:
        return {"enabled": self.enabled, "model": self.s.tts_model, "chars_this_month": self.usage.get(self._month(), 0),
                "account": self.account,
                "monthly_limit": self.s.tts_monthly_char_limit,
                "paused": self.blocked_why if time.monotonic() < self.blocked_until else ""}

    def _store(self, path: Path, data: bytes) -> None:
        try:
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
            files = sorted(self.cache.glob("*.lts"), key=lambda p: p.stat().st_mtime)
            for old in files[:-CACHE_MAX_FILES]:
                old.unlink(missing_ok=True)
        except OSError as e:
            log.warning("tts cache write failed: %s", e)
