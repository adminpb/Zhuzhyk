"""Жужик voice service: speech-to-text (faster-whisper on the GPU) and speaker recognition (voice prints).

Internal only: the backend reaches it at http://voice:8001 on the compose network; the TV never talks to it.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import re
import threading
import time
import uuid
import wave
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel

log = logging.getLogger("zhuzhyk.voice")
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")

SR = 16000
STT_MODEL = os.getenv("STT_MODEL", "large-v3")   # turbo was faster but misheard Ukrainian (and slipped into Russian)
SPEAKER_MODEL = os.getenv("SPEAKER_MODEL", "/opt/models/wespeaker_en_voxceleb_resnet34_LM.onnx")
# Score = cosine similarity of L2-normalised WeSpeaker ResNet34 embeddings of the voiced audio (see _score).
# A real voice through the far-field TV mic scores lower than clean audio; tune from the logged "all=" scores.
MATCH_THRESHOLD = float(os.getenv("VOICE_MATCH_THRESHOLD", "0.55"))
# A confidently recognized voice quietly adds the utterance to its print (keeps it current with the TV mic).
ADAPT_MARGIN = 0.04   # recognized at threshold+0.04: clearly them, the print learns from every such phrase
MAX_SAMPLES = 80   # the more someone talks to ZHUZHYK, the more of their voice (moods, distances) the print holds
OUTLIER_SIM = 0.5   # an enrolment utterance this unlike the group's mean is someone else
DATA = Path(os.getenv("VOICE_DATA", "/data"))
PROFILES = DATA / "voices.json"
MAX_SECONDS = 30.0
MIN_SPEAKER_SECONDS = 0.8   # of actual speech (after VAD): shorter is too little to tell voices apart
GOOD_SAMPLE_SECONDS = 1.5   # shorter utterances give noisy prints: kept out of a profile when longer ones exist
CACHE_SIZE = 200
# The last N utterances are kept on disk (data/voice/clips, local only) to calibrate the threshold on real voices.
KEEP_CLIPS = int(os.getenv("VOICE_KEEP_CLIPS", "300"))
CLIPS = DATA / "clips"
# Whisper's prompt: the names it must spell right (his own and the home owner's). STT_PROMPT overrides it.
OWNER_NAME = " ".join(os.getenv("OWNER_NAME", "").split())
# the names in Whisper's prompt and hotwords: on noise it "hears" just them, «Жужик Жужик, Вовчик Жужика Жужика»
_NAME_STEMS = ("жуж", "жуч", "вовч") + ((OWNER_NAME.lower()[:4],) if len(OWNER_NAME) >= 4 else ())


def _names(text: str) -> list[str]:
    """The words of a phrase made only of the prompt's names (his and the owner's); [] if it says anything else."""
    words = re.findall(r"\w+", text.lower())
    return words if words and all(w.startswith(_NAME_STEMS) for w in words) else []


# his name, boosted in the decoder: without it Whisper now and then hears «Жужику» as «з ножику»
HOTWORDS = os.getenv("STT_HOTWORDS", "").strip() or "Жужик Жужику Жужика"
INITIAL_PROMPT = os.getenv("STT_PROMPT", "").strip() or (f"Жужик, {OWNER_NAME}." if OWNER_NAME else "Жужик.")
# Whisper sometimes echoes the prompt on near-silence: these alone are not speech.
_PROMPT_ECHOES = {INITIAL_PROMPT.strip(" .,!"), "Жужик", "Вовчик", "Жужик, Вовчик"} | (
    {OWNER_NAME} if OWNER_NAME else set())

DOUBTFUL = -0.5   # Whisper's own average log-probability of the words: below it a word or two are checked again

# Things Whisper "hears" in silence or noise (trained on subtitled video).
_HALLUCINATIONS = re.compile(
    r"(дякую за перегляд|субтитр|продовження в наступн|підписуйтесь|редактор субтитрів|thanks for watching|"
    r"thank you for watching|subscribe|amara\.org|спасибо за просмотр|продолжение следует)",
    re.IGNORECASE,
)


class EnrollBody(BaseModel):
    name: str
    utterance_ids: list[str]


class Engine:
    def __init__(self) -> None:
        self.device = "cuda"
        self.stt_model = STT_MODEL
        self.whisper = self._load_whisper()
        self.extractor = self._load_extractor()
        self.gpu_lock = threading.Lock()
        self.emb_lock = threading.Lock()
        self.prof_lock = threading.Lock()   # adapt, enroll and forget run in parallel worker threads
        self.cache: OrderedDict[str, tuple[np.ndarray, float]] = OrderedDict()   # uid -> (print, speech s)
        self.profiles: dict[str, dict] = self._load_profiles()

    def _load_whisper(self):
        from faster_whisper import WhisperModel

        try:
            m = WhisperModel(STT_MODEL, device="cuda", compute_type="float16")
            # warm-up so the first real request is fast
            list(m.transcribe(np.zeros(SR, dtype=np.float32), language="uk")[0])
            return m
        except Exception as e:  # noqa: BLE001 - any CUDA/cuDNN failure means CPU fallback
            log.warning("CUDA whisper failed (%s); falling back to CPU 'small' int8", e)
            self.device, self.stt_model = "cpu", "small"
            return WhisperModel("small", device="cpu", compute_type="int8")

    def _load_extractor(self):
        import sherpa_onnx

        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=SPEAKER_MODEL, num_threads=2, provider="cpu")
        if not cfg.validate():
            raise RuntimeError(f"bad speaker model config: {SPEAKER_MODEL}")
        return sherpa_onnx.SpeakerEmbeddingExtractor(cfg)

    # ---- profiles
    def _load_profiles(self) -> dict[str, dict]:
        try:
            return json.loads(PROFILES.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except Exception as e:  # noqa: BLE001
            # never overwrite a damaged file with an empty one: keep it aside for a manual fix
            bad = PROFILES.with_name(f"voices.corrupt-{int(time.time())}.json")
            log.error("cannot read %s (%s): moved to %s, starting with no voices", PROFILES, e, bad.name)
            try:
                PROFILES.replace(bad)
            except OSError:
                pass
            return {}

    def _save_profiles(self) -> None:
        DATA.mkdir(parents=True, exist_ok=True)
        tmp = PROFILES.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.profiles, ensure_ascii=False), encoding="utf-8")
        tmp.replace(PROFILES)

    # ---- work (runs in a thread)
    @staticmethod
    def speech_only(audio: np.ndarray) -> np.ndarray:
        """Just the voiced parts: silence and room noise from a far-field TV mic spoil voice prints."""
        from faster_whisper.vad import VadOptions, get_speech_timestamps

        ts = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=250, speech_pad_ms=60))
        if not ts:
            return audio[:0]
        return np.concatenate([audio[t["start"]:t["end"]] for t in ts])

    def embed(self, speech: np.ndarray) -> np.ndarray:
        rms = float(np.sqrt(np.mean(speech ** 2))) + 1e-9
        speech = np.clip(speech * (0.1 / rms), -1.0, 1.0).astype(np.float32)   # level-normalise
        with self.emb_lock:
            s = self.extractor.create_stream()
            s.accept_waveform(sample_rate=SR, waveform=speech)
            s.input_finished()
            e = np.asarray(self.extractor.compute(s), dtype=np.float32)
        return e / (np.linalg.norm(e) + 1e-9)

    @staticmethod
    def _score(emb: np.ndarray, p: dict) -> float:
        """Half similarity to the mean print, half to the closest recorded utterances.

        Few samples: only the closest one counts (one bad sample must not drag a real match down);
        many samples: the closest three (one lucky look-alike must not carry a stranger).
        """
        mean_sim = float(np.dot(emb, np.asarray(p["embedding"], dtype=np.float32)))
        samples = p.get("embeddings") or []
        if not samples:
            return mean_sim
        k = 1 if len(samples) < 6 else 2 if len(samples) < 12 else 3
        sims = sorted((float(np.dot(emb, np.asarray(e, dtype=np.float32))) for e in samples), reverse=True)[:k]
        return 0.5 * mean_sim + 0.5 * sum(sims) / len(sims)

    def identify(self, emb: np.ndarray) -> tuple[str | None, float, dict[str, float]]:
        scores = {name: self._score(emb, p) for name, p in self.profiles.items()}
        best = max(scores, key=scores.get) if scores else None
        score = scores.get(best, 0.0) if best else 0.0
        return (best if score >= MATCH_THRESHOLD else None), score, scores

    def _read(self, audio: np.ndarray, lang: str, **names: str) -> tuple[str, float, float]:
        """(text, how sure Whisper is of the words, how sure it is that there are none)."""
        with self.gpu_lock:
            segments, _ = self.whisper.transcribe(audio, language=lang, beam_size=5, vad_filter=True,
                                                  condition_on_previous_text=False, **names)
            segments = list(segments)
        return (" ".join(s.text.strip() for s in segments).strip(), min((s.avg_logprob for s in segments), default=0.0),
                max((s.no_speech_prob for s in segments), default=0.0))

    def noise(self, audio: np.ndarray, lang: str, text: str, sure: float) -> bool:
        """A word or two it is not sure of: read again without the names. In noise it then hears nothing or a
        «Дякую». On this home's recordings calls are never below -0.44, noise never above -0.55."""
        alone = bool(_names(text))   # nothing but his name: over a song it is "heard" with full confidence
        if not alone and (sure >= DOUBTFUL or len(re.findall(r"\w+", text)) > 2):
            return False
        plain, _, silence = self._read(audio, lang)
        return not plain or silence > 0.35 or (alone and "ж" not in plain.lower())   # «служику», «з ножику» are calls

    def transcribe(self, audio: np.ndarray, lang: str) -> tuple[str, bool]:
        """(text, it is most likely noise, unless the voice is a known one)."""
        text, sure, _ = self._read(audio, lang, initial_prompt=INITIAL_PROMPT, hotwords=HOTWORDS)
        text = self._clean(text)
        return text, bool(text) and self.noise(audio, lang, text, sure)

    def _clean(self, text: str) -> str:
        if _HALLUCINATIONS.search(text) or not re.search(r"\w", text):
            return ""
        # a decoder loop ("та, ё, ё, ё, ё…"): better to ask again than to answer nonsense
        words = re.findall(r"\w+", text.lower())
        if len(words) >= 5 and max(words.count(w) for w in set(words)) >= max(4, len(words) // 2):
            return ""
        # Whisper sometimes echoes the prompt on near-silence
        if text.strip(" .,!") in _PROMPT_ECHOES:
            return ""
        return text

    def remember(self, emb: np.ndarray, speech_s: float) -> str:
        uid = uuid.uuid4().hex
        self.cache[uid] = (emb, speech_s)
        while len(self.cache) > CACHE_SIZE:
            self.cache.popitem(last=False)
        return uid

    def add_samples(self, name: str, embs: list[np.ndarray]) -> int:
        with self.prof_lock:
            return self._add_samples(name, embs)

    def forget(self, name: str) -> bool:
        with self.prof_lock:
            if self.profiles.pop(name, None) is None:
                return False
            self._save_profiles()
            return True

    def _add_samples(self, name: str, embs: list[np.ndarray]) -> int:
        p = self.profiles.get(name) or {"samples": 0}
        samples = [np.asarray(e, dtype=np.float32) for e in p.get("embeddings") or []]
        if not samples and p.get("embedding"):
            samples = [np.asarray(p["embedding"], dtype=np.float32)]   # print from before per-sample storage
        samples = (samples + list(embs))[-MAX_SAMPLES:]
        mean = np.mean(samples, axis=0)
        mean = mean / (np.linalg.norm(mean) + 1e-9)
        self.profiles[name] = {
            "embedding": mean.round(6).tolist(),
            "embeddings": [e.round(6).tolist() for e in samples],
            "samples": len(samples),
            "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        self._save_profiles()
        return len(samples)

    def enroll(self, name: str, ids: list[str]) -> int:
        got = [self.cache[i] for i in ids if i in self.cache]
        good = [e for e, sec in got if sec >= GOOD_SAMPLE_SECONDS]
        embs = good if good else [e for e, _ in got]
        if len(good) < len(got) and good:
            log.info("enroll '%s': skipped %d short utterance(s)", name, len(got) - len(good))
        if len(embs) >= 3:
            # A conversation can mix voices (someone else chimed in): drop utterances unlike the rest.
            mean = np.mean(embs, axis=0)
            mean = mean / (np.linalg.norm(mean) + 1e-9)
            kept = [e for e in embs if float(np.dot(e, mean)) >= OUTLIER_SIM]
            if len(kept) < len(embs):
                log.info("enroll '%s': dropped %d unlike utterance(s)", name, len(embs) - len(kept))
            embs = kept
        return self.add_samples(name, embs) if embs else 0

    def keep_clip(self, body: bytes, meta: dict) -> None:
        """Save the raw utterance for calibration; only the newest KEEP_CLIPS stay."""
        if KEEP_CLIPS <= 0:
            return
        CLIPS.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        (CLIPS / f"{stamp}_{meta['uid'] or 'none'}.wav").write_bytes(body)
        with (CLIPS / "clips.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps({"at": stamp, **meta}, ensure_ascii=False) + "\n")
        old = sorted(CLIPS.glob("*.wav"))[:-KEEP_CLIPS]
        for f in old:
            f.unlink(missing_ok=True)
        if old:   # the index follows the clips that are still there
            log_path = CLIPS / "clips.jsonl"
            lines = log_path.read_text(encoding="utf-8").splitlines()
            if len(lines) > KEEP_CLIPS:
                log_path.write_text("\n".join(lines[-KEEP_CLIPS:]) + "\n", encoding="utf-8")


def decode_wav(data: bytes) -> np.ndarray:
    """PCM WAV (8/16/32-bit, any rate, any channels) → mono float32 at 16 kHz."""
    with wave.open(io.BytesIO(data)) as w:
        ch, width, rate = w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(min(w.getnframes(), int(MAX_SECONDS * rate)))
    if width == 2:
        audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 4:
        audio = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    elif width == 1:
        audio = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"unsupported sample width {width}")
    if ch > 1:
        audio = audio.reshape(-1, ch).mean(axis=1)
    if rate != SR:
        n = int(len(audio) * SR / rate)
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    return audio


engine: Engine | None = None
_background: set[asyncio.Task] = set()


def background(fn, *args, note: str = "") -> None:
    """Disk writes that the reply does not wait for."""
    async def run():
        try:
            r = await asyncio.to_thread(fn, *args)
            if note:
                log.info("%s (%s samples)", note, r)
        except Exception:  # noqa: BLE001
            log.exception("background task failed")
    t = asyncio.create_task(run())
    _background.add(t)
    t.add_done_callback(_background.discard)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global engine
    t = time.time()
    engine = await asyncio.to_thread(Engine)
    log.info("voice ready: stt=%s on %s, speaker model=%s, %d voices, %.1fs",
             engine.stt_model, engine.device, Path(SPEAKER_MODEL).name, len(engine.profiles), time.time() - t)
    yield


app = FastAPI(title="Жужик voice", lifespan=lifespan)


@app.get("/health")
async def health():
    return {"ok": True, "stt_model": engine.stt_model, "device": engine.device, "voices": len(engine.profiles),
            "threshold": MATCH_THRESHOLD}


@app.post("/transcribe")
async def transcribe(request: Request, lang: str = "uk", mode: str = ""):
    """mode: "" = a phrase said to him: whose voice it is, kept for calibration, may improve the print;
    "once" = the same, but nothing is kept (music in the background); "glance" = only the words, nothing is kept."""
    body = await request.body()
    if not body:
        raise HTTPException(400, "empty body")
    t0 = time.time()
    try:
        audio = await asyncio.to_thread(decode_wav, body)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"cannot decode audio: {e}") from e
    duration = len(audio) / SR
    lang = (lang or "uk")[:2].lower()

    # Whisper (GPU) and the voice print (CPU) run side by side
    stt = asyncio.create_task(asyncio.to_thread(engine.transcribe, audio, lang))
    speech = await asyncio.to_thread(engine.speech_only, audio)
    speech_s = len(speech) / SR
    emb_task = asyncio.create_task(asyncio.to_thread(engine.embed, speech)) if speech_s >= MIN_SPEAKER_SECONDS and mode != "glance" else None
    text, noise = await stt
    names = _names(text) if text else []
    if names and (len(names) >= 2 or speech_s < 0.35):
        # the names are boosted in the decoder (prompt, HOTWORDS): on noise Whisper "hears" only them, again and
        # again («Жужика Жужика», «Жужик Жужик, Вовчик Жужика Жужика»), however long the noise. A real call is one
        # «Жужику!» or the name with words; names alone, two or more, are dropped.
        log.info("dropped names alone, heard in noise (%.2fs speech): %r", speech_s, text)
        text = ""
    name, score, uid, scores = None, 0.0, None, {}
    if emb_task is not None:
        emb = await emb_task
        uid = engine.remember(emb, speech_s)
        name, score, scores = engine.identify(emb)
        if noise and name is None:
            log.info("dropped, noise that sounded like words (%.2fs speech): %r", speech_s, text)
            text = ""
        if not mode and name and text and score >= MATCH_THRESHOLD + ADAPT_MARGIN and speech_s >= GOOD_SAMPLE_SECONDS:
            background(engine.add_samples, name, [emb], note=f"adapted voice '{name}'")
    elif noise:
        text = ""
    if mode != "glance":   # one a second while music plays
        log.info("transcribe %.1fs audio (%.1fs speech) in %dms: %d chars, speaker=%s score=%.2f all=%s",
                 duration, speech_s, (time.time() - t0) * 1000, len(text), name, score,
                 {k: round(v, 2) for k, v in scores.items()})
    best = max(scores, key=scores.get) if scores else None
    if not mode:
        background(engine.keep_clip, body, {
            "uid": uid, "speech": round(speech_s, 2), "chars": len(text), "name": name,
            "scores": {k: round(v, 3) for k, v in scores.items()}})
    return {"text": text, "language": lang, "duration": round(duration, 2), "speech": round(speech_s, 2),
            "utterance_id": uid,
            # best: the closest known voice even below the threshold (the backend uses it for conversation continuity)
            "speaker": {"name": name, "score": round(score, 3), "best": best}}


@app.post("/voices/enroll")
async def enroll(body: EnrollBody):
    name = body.name.strip()[:40]
    if not name:
        raise HTTPException(400, "empty name")
    n = await asyncio.to_thread(engine.enroll, name, body.utterance_ids)
    if not n:
        raise HTTPException(404, "no usable utterances (expired or too short)")
    log.info("enrolled voice '%s' (+%d, total %d samples)", name, len(body.utterance_ids), n)
    return {"name": name, "samples": n}


@app.get("/voices")
async def voices():
    return [{"name": k, "samples": v["samples"], "updated": v["updated"]} for k, v in engine.profiles.items()]


@app.delete("/voices/{name}")
async def forget(name: str):
    if not await asyncio.to_thread(engine.forget, name):
        raise HTTPException(404, "unknown voice")
    log.info("forgot voice '%s'", name)
    return Response(status_code=204)
