"""SHUSHYK API contract v1: the reply Claude must return and the WebSocket envelopes.

The TV animation controller only knows the values listed here. Anything else
coming from the model is coerced to a safe default instead of reaching the TV.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field, field_validator

API_VERSION = 1


class AvatarState(str, Enum):
    idle = "idle"
    listening = "listening"
    thinking = "thinking"
    speaking = "speaking"
    sleeping = "sleeping"
    error = "error"


class Emotion(str, Enum):
    neutral = "neutral"
    happy = "happy"
    curious = "curious"
    surprised = "surprised"
    concerned = "concerned"
    confused = "confused"
    playful = "playful"
    excited = "excited"
    love = "love"
    sad = "sad"
    grumpy = "grumpy"
    shy = "shy"
    proud = "proud"
    scared = "scared"
    bored = "bored"
    sleepy = "sleepy"
    dizzy = "dizzy"


class Gesture(str, Enum):
    none = "none"
    nod = "nod"
    head_shake = "head_shake"
    head_tilt = "head_tilt"
    small_wave = "small_wave"
    look_up = "look_up"
    shrug = "shrug"
    hop = "hop"
    wiggle = "wiggle"
    shiver = "shiver"
    sigh = "sigh"
    giggle = "giggle"
    bow = "bow"
    look_around = "look_around"
    stretch = "stretch"


class Command(str, Enum):
    """Something SHUSHYK does himself right after speaking, because someone asked him to."""

    none = "none"
    sleep = "sleep"                  # go to sleep (wakes when called by name or by the remote)
    volume_up = "volume_up"          # the TV louder
    volume_down = "volume_down"      # the TV quieter
    speak_slower = "speak_slower"
    speak_faster = "speak_faster"
    calm = "calm"                    # no antics for five minutes
    play = "play"                    # antics allowed again
    set_alarm = "set_alarm"          # wake someone at alarm_time (home time, TIMEZONE), saying alarm_message
    cancel_alarm = "cancel_alarm"    # switch the alarm off
    youtube = "youtube"              # put media_query on YouTube (the TV's YouTube app; SHUSHYK stays in the background)
    media_pause = "media_pause"      # pause what is playing
    media_resume = "media_resume"    # go on playing
    media_close = "media_close"      # stop the video and come back to the screen


class Effect(str, Enum):
    """A visual trick or movie flashback the TV plays with the reply."""

    none = "none"
    matrix = "matrix"            # green falling glyphs + bullet-time dodge (The Matrix)
    rain = "rain"                # rain, a happy dance (the flowers get a drink)
    moon = "moon"                # flies across a full moon as a silhouette (E.T.)
    hyperspace = "hyperspace"    # jump to hyperspace and back (Star Wars)
    terminator = "terminator"    # red HUD, sinks away, comes back (Terminator)
    spin = "spin"
    dance = "dance"
    fly_around = "fly_around"
    peekaboo = "peekaboo"
    firefly = "firefly"
    hairdo = "hairdo"            # he untangles his antennae by magic (a draught ruins it)
    propeller = "propeller"      # tiny wings at full power and he takes off
    lights_off = "lights_off"    # a prank: the light goes off for a moment, only his eyes glow


class SpeakingStyle(str, Enum):
    friendly = "friendly"
    calm = "calm"
    excited = "excited"
    serious = "serious"
    playful = "playful"


SUPPORTED_LANGUAGES = ("uk", "en", "de", "pl")

ALARM_MESSAGE_MAX = 140
_HHMM = re.compile(r"^\s*(\d{1,2})\s*[:.\-hг]\s*(\d{2})(?:\s*:\s*\d{2})?\s*$", re.I)


def normalize_hhmm(v: Any) -> str:
    """Clock time as "HH:MM": 7:00 / 7.00 / 07:00:00 become 07:00; anything else (not a 24-hour time) becomes ""."""
    m = _HHMM.match(str(v or ""))
    if not m:
        return ""
    h, mi = int(m.group(1)), int(m.group(2))
    return f"{h:02d}:{mi:02d}" if 0 <= h <= 23 and 0 <= mi <= 59 else ""


def clip_alarm_message(v: Any) -> str:
    """One short spoken line: single spaces, at most ALARM_MESSAGE_MAX characters, cut at a word."""
    text = " ".join(str(v or "").split())
    if len(text) <= ALARM_MESSAGE_MAX:
        return text
    cut = text[:ALARM_MESSAGE_MAX]
    return (cut[: cut.rfind(" ")] if " " in cut else cut).rstrip(" ,;:-–—")


class AssistantReply(BaseModel):
    """What one SHUSHYK turn produces (readme §9.1)."""

    text: str = Field(min_length=1, max_length=2000)
    language: str = "uk"
    emotion: Emotion = Emotion.neutral
    gesture: Gesture = Gesture.none
    effect: Effect = Effect.none
    command: Command = Command.none
    avatar_state: AvatarState = AvatarState.speaking
    speaking_style: SpeakingStyle = SpeakingStyle.friendly
    # Stage 6 (Smart Home) and Stage 5 (Memory) fill these; today they are always empty.
    actions: list[dict[str, Any]] = Field(default_factory=list)
    memory_updates: list[str] = Field(default_factory=list)
    # Name under which to remember the current speaker's voice ("" = nothing to remember).
    remember_voice: str = ""
    # With command=set_alarm: when ("HH:MM", 24-hour, home time) and the phrase Жужик wakes the person with.
    alarm_time: str = ""
    alarm_message: str = ""
    # With command=youtube: what to find («мультик про Лунтика», «Океан Ельзи Обійми»).
    media_query: str = ""
    # Filled by the server, not the model: the video found for media_query ({video_id, title, channel} or {query}).
    media: dict[str, Any] = Field(default_factory=dict)

    @field_validator("language", mode="before")
    @classmethod
    def _lang(cls, v: Any) -> str:
        v = str(v or "").strip().lower()[:2]
        return v if v.isalpha() and len(v) == 2 else "uk"

    @field_validator("alarm_time", mode="before")
    @classmethod
    def _alarm_time(cls, v: Any) -> str:
        return normalize_hhmm(v)

    @field_validator("alarm_message", mode="before")
    @classmethod
    def _alarm_message(cls, v: Any) -> str:
        return clip_alarm_message(v)

    @field_validator("emotion", "gesture", "effect", "command", "speaking_style", "avatar_state", mode="before")
    @classmethod
    def _unknown_to_default(cls, v: Any, info) -> Any:
        enum = {
            "emotion": Emotion,
            "gesture": Gesture,
            "effect": Effect,
            "command": Command,
            "speaking_style": SpeakingStyle,
            "avatar_state": AvatarState,
        }[info.field_name]
        try:
            return enum(v)
        except ValueError:
            return cls.model_fields[info.field_name].default


def reply_json_schema() -> dict[str, Any]:
    """JSON schema sent to Claude as output_config.format.

    Hand-written rather than generated so it stays within what structured
    outputs accept (every property required, no additional properties).
    """

    def enum(e: type[Enum]) -> dict[str, Any]:
        return {"type": "string", "enum": [m.value for m in e]}

    return {
        "type": "object",
        "properties": {
            "text": {"type": "string"},
            "language": {"type": "string"},
            "emotion": enum(Emotion),
            "gesture": enum(Gesture),
            "effect": enum(Effect),
            "command": enum(Command),
            "speaking_style": enum(SpeakingStyle),
            "remember_voice": {"type": "string"},
            "memory_updates": {"type": "array", "items": {"type": "string"}},
            "alarm_time": {"type": "string"},
            "alarm_message": {"type": "string"},
            "media_query": {"type": "string"},
        },
        "required": ["text", "language", "emotion", "gesture", "effect", "command", "speaking_style", "remember_voice",
                     "memory_updates", "alarm_time", "alarm_message", "media_query"],
        "additionalProperties": False,
    }


def fallback_reply(language: str = "uk", reason: str = "error") -> AssistantReply:
    texts = {
        "uk": "Ой, я на мить загубив думку. Спробуєш ще раз?",
        "en": "Oops, I lost my train of thought for a moment. Could you try again?",
        "de": "Hoppla, kurz den Faden verloren. Versuchst du es noch einmal?",
        "pl": "Ojej, coś mi umknęło. Spróbujesz jeszcze raz?",
    }
    return AssistantReply(
        text=texts.get(language, texts["uk"]),
        language=language if language in texts else "uk",
        emotion=Emotion.confused,
        gesture=Gesture.head_tilt,
        avatar_state=AvatarState.speaking,
        speaking_style=SpeakingStyle.calm,
    )


class Envelope(BaseModel):
    """Every WebSocket message, both directions."""

    v: int = API_VERSION
    type: str
    id: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class ChatRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    session_id: str | None = None
    language: str | None = None
    utterance_id: str | None = None   # from /api/stt: lets the backend know whose voice this was


class ChatResponse(BaseModel):
    v: int = API_VERSION
    session_id: str
    reply: AssistantReply
