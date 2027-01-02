"""«Жужику, далі» over a song is obeyed at once, even when the room never goes quiet."""

import asyncio
import sys
from collections import deque
from types import ModuleType, SimpleNamespace

import numpy as np

try:
    import sounddevice  # noqa: F401
except (ImportError, OSError):   # CI has no sound card: nothing here opens a microphone
    sys.modules["sounddevice"] = ModuleType("sounddevice")

import ears as e

LOUD = np.full(e.FRAME, 6000, dtype=np.int16)
QUIET = np.zeros(e.FRAME, dtype=np.int16)


class Room:
    """Ears with a microphone that is never quiet (or goes quiet after some frames) and a fake Whisper."""

    def __init__(self, glances, whole="", quiet_after=10**9):
        self.glances, self.whole, self.quiet_after = list(glances), whole, quiet_after
        self.recent_rms, self.ambient, self.preroll = deque(), 50.0, deque()
        self.window, self.respeaker = deque([LOUD]), None
        self.frames, self.modes, self.events = 0, [], []

    async def next_frame(self):
        self.frames += 1
        await asyncio.sleep(0.001)
        return LOUD if self.frames < self.quiet_after else QUIET

    async def transcribe(self, pcm, lang, mode=""):
        self.modes.append(mode)
        text = self.whole if mode != "glance" else self.glances.pop(0) if self.glances else ""
        return SimpleNamespace(status_code=200, json=lambda: {"text": text, "speaker": {"name": "А"}})

    async def send_event(self, type_, payload):
        self.events.append((type_, payload))

    def results(self):
        return [p["text"] for t, p in self.events if t == "stt.result"]


def _run(room, monkeypatch):
    monkeypatch.setattr(e, "PEEK_STEP", 0.02)
    asyncio.run(asyncio.wait_for(e.Recording(room, "music", "uk", [LOUD] * 5).run(), 20))
    assert room.events[-1][0] == "stt.end"


def test_a_simple_word_does_not_wait_for_quiet(monkeypatch):
    room = Room(["ла-ла Жужику", "Жужику, далі а ти чув"])
    _run(room, monkeypatch)
    assert room.results() == ["Жужику, далі"]
    assert "once" not in room.modes and not room.window   # not heard a second time


def test_any_other_phrase_is_still_heard_to_its_end(monkeypatch):
    room = Room(["Жужику", "Жужику, зроби"], whole="Жужику, зроби світло теплішим", quiet_after=150)
    _run(room, monkeypatch)
    assert room.results() == ["Жужику, зроби світло теплішим"] and room.modes[-1] == "once"


def test_next_alone_counts_when_nothing_follows(monkeypatch):
    room = Room(["Жужику, наступна", "Жужику, наступна."])
    _run(room, monkeypatch)
    assert room.results() == ["Жужику, далі"] and "once" not in room.modes


def test_next_week_is_a_question_not_a_skip(monkeypatch):
    for glances in (["Жужику, наступного", "Жужику, наступного тижня"], ["Жужику, наступна", "Жужику, наступна зупинка"]):
        room = Room(glances, whole="Жужику, наступного тижня буде дощ?", quiet_after=150)
        _run(room, monkeypatch)
        assert room.results() == ["Жужику, наступного тижня буде дощ?"] and room.modes[-1] == "once"


def test_a_broken_look_does_not_lose_the_phrase(monkeypatch):
    room = Room([], whole="Жужику, далі", quiet_after=100)
    look = room.transcribe

    async def broken(pcm, lang, mode=""):
        if mode == "glance":
            raise e.httpx.ConnectError("down")
        return await look(pcm, lang, mode)
    room.transcribe = broken
    _run(room, monkeypatch)
    assert room.results() == ["Жужику, далі"]
