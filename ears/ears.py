"""ZHUZHYK's ears on the PC: a USB microphone (ReSpeaker Mic Array) instead of the TV's own mic.

Keeps one WebSocket to the backend (/ws/ears). When a TV page wants to listen, the backend sends ears.listen;
this program records one phrase from the microphone (the same energy VAD and modes as the TV app's
VoiceRecorder.kt: push / follow / wake), posts it to /api/stt (Whisper + voice prints, exactly as the TV does)
and reports the same stt.* events, which the backend relays to the page.

The microphone runs all the time, so a phrase never loses its first syllable: half a second before the start
is always at hand. Without a microphone this program stays disconnected and the TV listens with its own mic.

On a ReSpeaker USB Mic Array (respeaker.py) it also sets the chip's sound processing (EARS_DSP) whenever the
microphone opens, and tells the page which way each phrase came from (EARS_TV_DOA, EARS_TV_FILTER).

While ZHUZHYK talks the ears stay open for one thing: somebody interrupting him (barge.py, EARS_BARGE). Then the
page hears stt.barge at once and goes quiet, and the phrase is recorded from half a second before.

While songs play on the TV (ears.music) it waits for one thing, his name: the last four seconds are looked through
every second (calls.py), everything else is thrown away unheard, nothing is kept on the disk.

Run:   ears\\.venv\\Scripts\\python ears\\ears.py      (settings: EARS_* variables, see the README)
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import logging.handlers
import os
import sys
import time
import wave
from collections import deque
from pathlib import Path
from urllib.parse import quote

import httpx
import numpy as np
import sounddevice as sd
import websockets

from barge import Barge
from beat import Beat
from calls import called, maybe_next
from respeaker import ReSpeaker, in_range, parse_range

ROOT = Path(__file__).resolve().parent.parent

SR = 16000
FRAME = 320                    # 20 ms at 16 kHz
PREROLL_FRAMES = 25            # 500 ms kept before the speech start
NOISE_FRAMES = 75              # the noise floor comes from the last 1.5 s before a recording
START_FRAMES = 3               # 60 ms above the threshold = speech
WAKE_START_FRAMES = 6          # asleep: 120 ms, a knock or a click does not wake him
END_SILENCE_FRAMES = 50        # 1 s of quiet = the end of a phrase
WAKE_END_SILENCE_FRAMES = 35   # asleep: 700 ms
MIN_VOICED_FRAMES = 10         # < 200 ms of voice = a click: keep waiting
WAKE_MIN_VOICED_FRAMES = 20    # asleep: at least 400 ms of voice
FOLLOW_MS = 6000               # the answer window after a question
NO_SPEECH_MS = 7000
MAX_SPEECH_MS = 15000
MUSIC_WINDOW_FRAMES = 200      # 4 s looked through for his name while music plays
MUSIC_STEP = 0.9               # seconds between two looks
PEEK_STEP = 0.6                # the same, while the phrase after his name goes on: is it a simple word?
PEEK_FRAMES = 300              # 6 s looked through then
BEAT_STEP = 2.0                # seconds between two words about the beat

log = logging.getLogger("ears")


def env_file() -> dict[str, str]:
    """The project's .env (the same token as the TV): KEY=value lines, nothing clever."""
    out: dict[str, str] = {}
    try:
        for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
            k, sep, v = line.strip().partition("=")
            if sep and k and not k.startswith("#"):
                out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out


ENV = env_file()


def setting(name: str, default: str = "") -> str:
    return os.environ.get(name) or ENV.get(name) or default


BACKEND = setting("EARS_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/")
TOKEN = setting("ZHUZHYK_TOKEN") or setting("SHUSHYK_TOKEN")
DEVICE = setting("EARS_DEVICE", "ReSpeaker")            # part of the input device's name
MIN_TALK_RMS = float(setting("EARS_MIN_TALK_RMS", "140"))     # awake: a quieter voice still counts
MIN_SPEECH_RMS = float(setting("EARS_MIN_WAKE_RMS", "220"))   # asleep: only clear speech wakes him
DSP_PRESET = setting("EARS_DSP", "quiet")                 # the ReSpeaker's processing: quiet (no noise suppression) | factory
TV_DOA = parse_range(setting("EARS_TV_DOA", ""))          # where the TV is, as the array hears it: "130-185" degrees
TV_FILTER = setting("EARS_TV_FILTER", "0") == "1"          # 1: phrases from there without his name are the TV's

BEAT_LAG = float(setting("EARS_BEAT_LAG", "0.05"))         # the way to the TV's picture: network + its frames; more = he moves earlier

BARGE = setting("EARS_BARGE", "1") != "0"                 # 0: nobody can interrupt him by voice
BARGE_DB = float(setting("EARS_BARGE_DB", "99"))          # 99: only learns and logs. Lower (4-15): voices stop him, and so do noises


# ---------------------------------------------------------------- microphone
class Resampler:
    """Any input rate → 16 kHz, linear, with the phase carried across blocks (the ReSpeaker itself records at
    16 kHz; Windows may hand it over at 44.1/48 kHz, so there is nothing above 8 kHz to alias)."""

    def __init__(self, rate: int) -> None:
        self.step = rate / SR
        self.pos = 0.0
        self.prev = np.zeros(1, dtype=np.float32)

    def __call__(self, x: np.ndarray) -> np.ndarray:
        if self.step == 1.0:
            return x
        buf = np.concatenate([self.prev, x])
        idx = np.arange(self.pos, len(buf) - 1, self.step)
        out = np.interp(idx, np.arange(len(buf)), buf).astype(np.float32)
        self.pos = (idx[-1] + self.step - (len(buf) - 1)) if len(idx) else self.pos - len(x)
        self.prev = buf[-1:]
        return out


class Mic:
    """The microphone, always on: 20 ms frames of 16 kHz int16 go to an asyncio queue."""

    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.frames: asyncio.Queue[np.ndarray] = asyncio.Queue(maxsize=500)
        self.failed = asyncio.Event()
        self.stream: sd.InputStream | None = None
        self._pending = np.zeros(0, dtype=np.float32)
        self._resample: Resampler | None = None
        self.name = ""
        self.latency = 0.0   # seconds from a sound to its frame here

    def find(self) -> tuple[int, int] | None:
        """(device index, sample rate) of the first input whose name contains DEVICE; 16 kHz when it can."""
        sd._terminate(); sd._initialize()   # see devices plugged in since the start
        apis = sd.query_hostapis()
        for i, d in enumerate(sd.query_devices()):
            if d["max_input_channels"] < 1 or DEVICE.lower() not in d["name"].lower():
                continue
            # MME converts any rate for us; the others only take the device's own
            for rate in (SR, int(d["default_samplerate"])):
                try:
                    sd.check_input_settings(device=i, channels=1, samplerate=rate, dtype="float32")
                except Exception:  # noqa: BLE001
                    continue
                self.name = f"{d['name']} ({apis[d['hostapi']]['name']}, {rate} Hz)"
                return i, rate
        return None

    def open(self) -> bool:
        found = self.find()
        if not found:
            return False
        dev, rate = found
        self._resample = Resampler(rate)
        self.failed.clear()
        self.stream = sd.InputStream(device=dev, channels=1, samplerate=rate, dtype="float32",
                                     blocksize=int(rate * 0.02), callback=self._callback)
        self.stream.start()
        self.latency = float(self.stream.latency)
        log.info("microphone: %s", self.name)
        return True

    def _callback(self, data, frames, t, status) -> None:   # the audio thread
        if status.input_overflow:
            log.debug("input overflow")
        self.loop.call_soon_threadsafe(self._feed, data[:, 0].copy())

    def _feed(self, block: np.ndarray) -> None:
        self._pending = np.concatenate([self._pending, self._resample(block)])
        while len(self._pending) >= FRAME:
            f = (np.clip(self._pending[:FRAME], -1, 1) * 32767).astype(np.int16)
            self._pending = self._pending[FRAME:]
            if self.frames.full():
                self.frames.get_nowait()   # nobody reads (busy uploading): drop the oldest
            self.frames.put_nowait(f)

    def watch(self) -> None:
        """A stream that stopped (the USB cable pulled out) marks the mic failed."""
        if self.stream is not None and not self.stream.active:
            self.failed.set()

    def close(self) -> None:
        if self.stream is not None:
            try:
                self.stream.abort(); self.stream.close()
            except Exception:  # noqa: BLE001
                pass
            self.stream = None


def rms(f: np.ndarray) -> float:
    return float(np.sqrt(np.mean(f.astype(np.float64) ** 2)))


def level(r: float) -> float:
    """RMS → 0..1 on a dB scale, as the TV app reports it (quiet room ≈ 0, speech ≈ 0.4-0.8)."""
    return float(min(1.0, max(0.0, (20 * np.log10(max(r, 1.0)) - 40) / 35)))


def wav(pcm: np.ndarray) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(pcm.astype("<i2").tobytes())
    return buf.getvalue()


# ---------------------------------------------------------------- one phrase
class Recording:
    """VoiceRecorder.kt's record() + upload(), on the always-open microphone."""

    def __init__(self, ears: "Ears", mode: str, lang: str, heard: list[np.ndarray] | None = None) -> None:
        self.ears, self.mode, self.lang = ears, mode, lang
        self.heard = heard   # modes barge, music: the phrase has begun already, this is its start
        self.stop_requested = False
        self.cancelled = False
        self.clock_reset = False
        self.t_speech = self.t_end = 0.0   # monotonic: the phrase, for its direction

        self.speech: list[np.ndarray] = []
        self.quick = ""      # mode music: «Жужику, далі», found before the phrase ended

    async def run(self) -> None:
        peek = asyncio.create_task(self.peek()) if self.mode == "music" else None
        try:
            try:
                pcm = await self.record()
            finally:
                if peek is not None:
                    peek.cancel()
            if self.quick and not self.cancelled:
                self.ears.window.clear()   # or the same words are found there once more
                await self.emit("stt.result", {"text": self.quick, "utterance_id": None, "speaker": {}})
                return
            if pcm is None or self.cancelled:
                return
            await self.emit("stt.processing")
            await self.upload(pcm)
        except Exception as e:  # noqa: BLE001
            if not self.cancelled:
                log.exception("recording failed")
                await self.error(-2, str(e) or "recorder failed")
        finally:
            if not self.cancelled:
                await self.emit("stt.end", {"mode": self.mode})

    async def peek(self) -> None:
        """«Жужику, далі» counts at once: with people talking in the room the quiet after it may never come."""
        t0 = time.monotonic()
        alone = False        # «наступна» and nothing after it at the last look
        while not self.quick:
            await asyncio.sleep(PEEK_STEP)
            heard = self.speech[-PEEK_FRAMES:]
            if not heard or self.mode != "music":
                continue
            try:
                r = await self.ears.transcribe(np.concatenate(heard), self.lang, "glance")
                text = str(r.json().get("text") or "") if r.status_code == 200 else ""
            except (httpx.HTTPError, ValueError):
                continue
            call = called(text)
            if maybe_next(text):
                if alone:    # twice the same: it is not the beginning of «наступного тижня…»
                    call = "Жужику, далі", True
                alone = True
            else:
                alone = False
            if call and call[1] and self.mode == "music":
                log.info("music: a simple word, %d ms after his name", (time.monotonic() - t0) * 1000)
                self.quick = call[0]

    async def emit(self, type_: str, payload: dict | None = None) -> None:
        await self.ears.send_event(type_, payload or {})

    async def error(self, code: int, message: str) -> None:
        if not self.cancelled:
            log.info("error %s %s", code, message)
            await self.emit("stt.error", {"code": code, "message": message})

    async def record(self) -> np.ndarray | None:
        ears = self.ears
        noise = float(np.percentile(ears.recent_rms, 20)) if ears.recent_rms else MIN_TALK_RMS / 3
        if ears.ambient > 0:
            noise = min(noise, ears.ambient * 2)   # someone may already be talking: never take that as noise
        pre = deque(ears.preroll, maxlen=PREROLL_FRAMES)
        speech = self.speech
        loud = quiet = voiced = frames = 0
        started = False
        t0 = time.monotonic()
        t_speech = 0.0
        if self.heard is not None:
            started, t_speech = True, t0
            speech.extend(self.heard)
            noise = min(noise, ears.ambient or MIN_TALK_RMS / 3)   # the last seconds were his own voice
            if self.mode == "barge":
                await self.emit("stt.barge")
        else:
            await self.emit("stt.ready", {"mode": self.mode})
        log.info("listening %s (noise rms=%.0f)", self.mode, noise)
        while not self.cancelled and not self.quick:
            if self.clock_reset:
                self.clock_reset, t0 = False, time.monotonic()
            # room: awake, always listening for his name; starts as strictly as wake, ends like a conversation
            wake = self.mode in ("wake", "room")
            try:
                f = await asyncio.wait_for(ears.next_frame(), timeout=1.5)
            except asyncio.TimeoutError:
                await self.error(3, "microphone stalled")
                return None
            r = rms(f)
            frames += 1
            if not wake and frames % 4 == 0:
                await self.emit("stt.level", {"rms": level(r)})
            threshold = max(noise * 2.5, MIN_SPEECH_RMS) if wake else max(noise * 3.0, MIN_TALK_RMS)
            if not started:
                if r > threshold:
                    loud += 1
                else:
                    loud = 0
                    noise = noise * 0.98 + r * 0.02   # follow slow background changes
                pre.append(f)
                if loud >= (WAKE_START_FRAMES if wake else START_FRAMES):
                    ears.ambient = noise
                    started, t_speech, voiced = True, time.monotonic(), loud
                    speech.extend(pre)
                    await self.emit("stt.begin")
                    log.info("speech begins after %d ms (rms=%.0f thr=%.0f)", (t_speech - t0) * 1000, r, threshold)
                elif self.stop_requested:
                    log.info("stopped before speech")
                    return None
                elif not wake and (time.monotonic() - t0) * 1000 > (FOLLOW_MS if self.mode == "follow" else NO_SPEECH_MS):
                    ears.ambient = noise
                    await self.error(6, "no speech heard")
                    return None
                continue
            speech.append(f)
            # the end of a phrase is softer than its start (Ukrainian endings fade): a lower bar to stay in speech
            if r > threshold * 0.6:
                if r > threshold * 0.8:
                    voiced += 1
                quiet = 0
            else:
                quiet += 1
            spoke = (time.monotonic() - t_speech) * 1000
            if quiet >= (WAKE_END_SILENCE_FRAMES if self.mode == "wake" else END_SILENCE_FRAMES) or self.stop_requested \
                    or spoke > MAX_SPEECH_MS:
                if self.mode == "barge" and voiced < MIN_VOICED_FRAMES and not self.stop_requested:
                    await self.error(7, "nobody was talking")   # the page lets him finish
                    return None
                if self.mode != "music" and voiced < (WAKE_MIN_VOICED_FRAMES if wake else MIN_VOICED_FRAMES) and not self.stop_requested:
                    started, voiced, loud, quiet = False, 0, 0, 0   # a click or a cough: keep waiting
                    speech.clear()
                    continue
                log.info("speech ends: %d ms, voiced %d ms", spoke, voiced * 20)
                self.t_speech, self.t_end = t_speech, time.monotonic()
                break
        if self.cancelled or self.quick or not speech:
            return None
        return np.concatenate(speech)

    async def upload(self, pcm: np.ndarray) -> None:
        t = time.monotonic()
        try:
            r = await self.ears.transcribe(pcm, self.lang, "once" if self.mode == "music" else "")
        except httpx.HTTPError as e:
            return await self.error(-503, f"pc stt unreachable: {e}")
        log.info("upload %d KB -> HTTP %d in %d ms", len(pcm) * 2 // 1024, r.status_code, (time.monotonic() - t) * 1000)
        if r.status_code == 401:
            return await self.error(-401, "unauthorized")
        if r.status_code != 200:
            return await self.error(-503 if r.status_code >= 500 or r.status_code == 404 else -500,
                                    f"pc stt HTTP {r.status_code}")
        data = r.json()
        text = str(data.get("text") or "").strip()
        if self.mode == "music":   # what came before his name was the song
            log.info("music: the whole phrase is %d chars", len(text))
            call = called(text, whole=True)
            if call:
                text = call[0]
            elif not (data.get("speaker") or {}).get("name"):   # nobody he knows: a line of the song sounded like his name
                log.info("music: no name in it")
                text = ""
            # a voice he knows called him a second ago: Whisper only lost the name this time
        sp = data.get("speaker") or {}
        rs = self.ears.respeaker
        doa = rs.direction(self.t_speech - 0.3, self.t_end) if rs is not None and self.t_end else None
        tv_side = doa is not None and TV_DOA is not None and in_range(doa, TV_DOA)
        log.info("recognized %d chars, speaker=%s score=%s, direction=%s%s", len(text), sp.get("name") or "-",
                 sp.get("score"), "-" if doa is None else f"{doa} deg", " (the TV's side)" if tv_side else "")
        if not text:
            return await self.error(7, "nothing recognized")
        await self.emit("stt.result", {"text": text, "utterance_id": data.get("utterance_id") or None,
                                       "speaker": {"name": sp.get("name") or None, "score": sp.get("score") or 0.0},
                                       "doa": doa, "from_tv": tv_side and TV_FILTER})


# ---------------------------------------------------------------- the connection
class Ears:
    def __init__(self, mic: Mic, http: httpx.AsyncClient, respeaker: ReSpeaker | None = None) -> None:
        self.mic, self.http, self.respeaker = mic, http, respeaker
        self.ws = None
        self.rec: Recording | None = None
        self.task: asyncio.Task | None = None
        self.preroll: deque[np.ndarray] = deque(maxlen=PREROLL_FRAMES)
        self.recent_rms: deque[float] = deque(maxlen=NOISE_FRAMES)
        self.ambient = 0.0
        self._reader: asyncio.Queue[np.ndarray] | None = None
        self.barge = Barge(ROOT / "data" / "ears" / "echo.json", BARGE_DB) if BARGE else None
        self._ref: Resampler | None = None
        self.lang = "uk"
        self.window: deque[np.ndarray] = deque(maxlen=MUSIC_WINDOW_FRAMES)
        self.muted_until = 0.0   # he talks himself: his own name there is not a call
        self.music: asyncio.Task | None = None
        self.beat = Beat()
        self.beats: asyncio.Task | None = None

    async def transcribe(self, pcm: np.ndarray, lang: str, mode: str = "") -> httpx.Response:
        return await self.http.post(f"{BACKEND}/api/stt?lang={quote(lang)}&mode={mode}", content=wav(pcm),
                                    headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "audio/wav"})

    async def listen_over_music(self) -> None:
        """Songs play: look for his name in the last seconds, again and again."""
        looks = calls = 0
        log.info("music: waiting for his name only")
        try:
            while True:
                await asyncio.sleep(MUSIC_STEP)
                if self.rec is not None or time.monotonic() < self.muted_until:
                    self.window.clear()   # heard already, or it is his own voice
                    continue
                if len(self.window) < 50:
                    continue
                heard = list(self.window)
                try:
                    r = await self.transcribe(np.concatenate(heard), self.lang, "glance")
                    text = str(r.json().get("text") or "") if r.status_code == 200 else ""
                except (httpx.HTTPError, ValueError):
                    continue
                looks += 1
                call = called(text)
                if call is None or self.rec is not None or time.monotonic() < self.muted_until:
                    continue
                calls += 1
                self.window.clear()
                words, simple = call
                if simple:   # «Жужику, далі»: done at once
                    log.info("music: called with a simple word")
                    await self.send_event("stt.result", {"text": words, "utterance_id": None, "speaker": {}})
                else:        # the page pauses the song, and the rest of the phrase is heard in quiet
                    log.info("music: called")
                    await self.send_event("music.called", {})
                    self.start(Recording(self, "music", self.lang, heard))
        finally:
            log.info("music is over: looked %d times, called %d", looks, calls)

    async def follow_the_beat(self) -> None:
        """Tells the page the tempo and the moment of the beat: he dances on the TV."""
        said = None
        while True:
            await asyncio.sleep(BEAT_STEP)
            if self.rec is not None or time.monotonic() < self.muted_until:
                self.beat.reset()   # the song stands still, or it is his own voice
                continue
            b = self.beat.read()
            if b is None:
                continue
            if said is None or abs(b["bpm"] - said) > 3:
                said = b["bpm"]
                log.info("music: the beat is %.0f a minute, sure %.2f%s", said, b["sure"], ", calm" if b["calm"] else "")
            b["age"] = round(b["age"] + self.mic.latency + BEAT_LAG, 3)
            await self.send_event("music.beat", b)

    def music_mode(self, on: bool) -> None:
        if on == (self.music is not None):
            return
        self.window.clear()
        if on:
            if self.rec is not None and self.rec.mode in ("wake", "room"):
                self.rec.cancelled = self.rec.stop_requested = True
            self.music = asyncio.create_task(self.listen_over_music())
            self.beat.reset()
            self.beats = asyncio.create_task(self.follow_the_beat())
        else:
            self.music.cancel()
            self.beats.cancel()
            self.music = self.beats = None

    async def pump(self) -> None:
        """Every frame: into the pre-roll and the noise history, and to a running recording."""
        while True:
            f = await self.mic.frames.get()
            if self.music is not None:
                self.window.append(f)
                self.beat.feed(f)
            if self._reader is not None:
                self._reader.put_nowait(f)
            else:
                self.preroll.append(f)
                self.recent_rms.append(rms(f))
                if self.barge is not None and self.barge.active:
                    try:
                        hit = self.barge.feed(f)
                    except Exception:  # noqa: BLE001 - he talks on, the ears must live
                        log.exception("barge-in failed")
                        self.barge.abort()
                        continue
                    if hit:
                        log.info("somebody interrupts him (%.1f dB over his voice, rms=%.0f)", self.barge.top, self.recent_rms[-1])
                        self.barge.abort()
                        self.muted_until = 0.0
                        self.start(Recording(self, "barge", self.lang, list(self.preroll)))

    async def next_frame(self) -> np.ndarray:
        return await self._reader.get()

    async def send_event(self, type_: str, payload: dict) -> None:
        if self.ws is not None:
            try:
                await self.ws.send(json.dumps({"v": 1, "type": "mic.event",
                                               "payload": {"type": type_, "payload": payload}}, ensure_ascii=False))
            except websockets.ConnectionClosed:
                pass

    def command(self, type_: str, payload: dict) -> None:
        rec = self.rec
        if type_ == "ears.music":
            self.music_mode(bool(payload.get("on")))
            return
        if type_ == "ears.handsfree_off":
            self.muted_until = time.monotonic() + 60
        elif type_ == "ears.spoken":
            self.window.clear()
            self.muted_until = time.monotonic() + 0.9   # the room's echo
        if type_ in ("ears.ref", "ears.speaking", "ears.spoken"):
            self.his_voice(type_, payload)
            return
        if type_ == "ears.listen":
            self.lang = str(payload.get("lang") or "uk")
            if self.barge is not None:
                self.barge.abort()
            mode = payload.get("mode") if payload.get("mode") in ("push", "follow", "wake", "room") else "push"
            if rec is not None:
                if not rec.cancelled and mode != rec.mode and rec.mode != "push":
                    # already open hands-free: the same recording, the new mode's rules (button, answer window)
                    log.info("listening %s -> %s", rec.mode, mode)
                    rec.mode, rec.stop_requested, rec.clock_reset = mode, False, True
                    asyncio.ensure_future(rec.emit("stt.ready", {"mode": mode}))
                else:
                    log.info("already recording (%s), request ignored", rec.mode)
                return
            self.start(Recording(self, mode, str(payload.get("lang") or "uk")))
        elif rec is None:
            return
        elif type_ == "ears.stop":
            rec.stop_requested = True
        elif type_ == "ears.cancel":
            rec.cancelled = rec.stop_requested = True
        elif type_ == "ears.handsfree_off" and rec.mode != "push":
            log.info("hands-free listening closed: ZHUZHYK speaks")
            rec.cancelled = rec.stop_requested = True
            asyncio.ensure_future(self.send_event("stt.end", {"mode": rec.mode, "closed": True}))

    def his_voice(self, type_: str, payload: dict) -> None:
        """What he is about to say (ears.ref), when the TV starts playing it and when it is over."""
        b = self.barge
        if b is None:
            return
        if type_ == "ears.ref":
            if payload.get("rate"):
                b.abort()
                b.ref_begin()
                self._ref = Resampler(int(payload["rate"]))
            if payload.get("pcm") and self._ref is not None:
                x = np.frombuffer(base64.b64decode(payload["pcm"]), dtype="<i2").astype(np.float32)
                b.ref_add(self._ref(x))
        elif type_ == "ears.speaking":
            if self.rec is None and not b.start(bool(payload.get("strict"))):
                log.info("he speaks without a copy of his voice (the TV's own?): no interrupting")
        else:
            lesson = b.stop()
            if lesson is not None:
                asyncio.ensure_future(asyncio.to_thread(b.learn, *lesson))

    def start(self, rec: Recording) -> None:
        self.rec = rec
        self._reader = asyncio.Queue()

        async def go():
            try:
                await rec.run()
            finally:
                if self.rec is rec:
                    self.rec, self._reader = None, None

        self.task = asyncio.create_task(go())

    def cancel_all(self) -> None:
        self.music_mode(False)
        if self.rec is not None:
            self.rec.cancelled = self.rec.stop_requested = True


async def session(mic: Mic, respeaker: ReSpeaker | None) -> None:
    """One life of the connection: the mic is open; returns when the mic or the server goes away."""
    url = BACKEND.replace("http", "ws", 1) + f"/ws/ears?token={quote(TOKEN)}"
    async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=4.0)) as http:
        ears = Ears(mic, http, respeaker)
        pump = asyncio.create_task(ears.pump())
        try:
            async with websockets.connect(url, ping_interval=20, ping_timeout=20, max_size=2**20) as ws:
                ears.ws = ws
                log.info("connected to %s", BACKEND)
                failed = asyncio.create_task(mic.failed.wait())
                while True:
                    recv = asyncio.create_task(ws.recv())
                    done, _ = await asyncio.wait({recv, failed}, timeout=2, return_when=asyncio.FIRST_COMPLETED)
                    mic.watch()
                    if failed in done or mic.failed.is_set():
                        recv.cancel()
                        log.warning("microphone lost")
                        return
                    if recv not in done:
                        recv.cancel()
                        continue
                    try:
                        msg = json.loads(recv.result())
                    except (ValueError, TypeError):
                        continue
                    ears.command(str(msg.get("type") or ""), msg.get("payload") or {})
        finally:
            ears.cancel_all()
            pump.cancel()


async def main() -> None:
    if not TOKEN:
        log.error("no ZHUZHYK_TOKEN: set it in %s or the environment", ROOT / ".env")
        sys.exit(2)
    loop = asyncio.get_running_loop()
    waiting_for_mic = False
    while True:
        mic = Mic(loop)
        respeaker: ReSpeaker | None = None
        try:
            if not mic.open():
                if not waiting_for_mic:
                    log.warning("no input device with %r in its name: waiting for it", DEVICE)
                    waiting_for_mic = True
                await asyncio.sleep(5)
                continue
            waiting_for_mic = False
            respeaker = open_respeaker(mic)
            await session(mic, respeaker)
        except websockets.InvalidStatus as e:
            log.warning("server refused the connection: %s", e)
            await asyncio.sleep(10)
        except websockets.ConnectionClosed as e:
            if e.rcvd and e.rcvd.code == 4000:
                log.error("another ears program took over: this one stops")
                return
            if e.rcvd and e.rcvd.code == 4401:
                log.error("the server rejected the token")
                await asyncio.sleep(30)
            else:
                log.info("connection closed (%s): reconnecting", e)
                await asyncio.sleep(2)
        except (OSError, asyncio.TimeoutError) as e:
            log.info("server unreachable (%s): retrying", e)
            await asyncio.sleep(5)
        except sd.PortAudioError as e:
            log.warning("microphone error: %s", e)
            await asyncio.sleep(5)
        except Exception:  # noqa: BLE001 - e.g. a handshake cut short while the backend restarts: never die
            log.exception("connection failed: retrying")
            await asyncio.sleep(5)
        finally:
            if respeaker is not None:
                respeaker.stop()
            mic.close()


def open_respeaker(mic: Mic) -> ReSpeaker | None:
    """A ReSpeaker array: its processing set (it forgets it at every power cycle) and its voice direction on."""
    if "respeaker" not in mic.name.lower():
        return None
    rs = ReSpeaker()
    if not rs.connect():
        return None
    try:
        rs.apply(DSP_PRESET)
    except Exception as e:  # noqa: BLE001 - the direction may still work
        log.warning("mic DSP settings failed: %s", e)
    rs.start()
    if TV_DOA:
        log.info("the TV is at %d-%d deg: %s", *TV_DOA, "its phrases without his name are ignored" if TV_FILTER
                 else "only logged (EARS_TV_FILTER=0)")
    return rs


def setup_logging() -> None:
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    handlers: list[logging.Handler] = [logging.handlers.RotatingFileHandler(
        Path(__file__).resolve().parent / "ears.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8")]
    if sys.stderr is not None:   # pythonw.exe (autostart) has no console
        handlers.append(logging.StreamHandler())
    for h in handlers:
        h.setFormatter(fmt)
        logging.getLogger().addHandler(h)
    logging.getLogger().setLevel(logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("websockets").setLevel(logging.WARNING)


if __name__ == "__main__":
    setup_logging()
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
    except BaseException:
        log.exception("ears stopped")   # pythonw has no console: leave the reason in the log
        raise
