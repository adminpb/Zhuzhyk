"""Interrupting ZHUZHYK: hearing a person while his own voice comes out of the TV.

His voice reaches the microphone louder than people in the room, and its waveform there no longer matches the
original (the TV's sound processing, the room), so it cannot be subtracted. How loud it should be in every
frequency band can be predicted, though: the PC makes the voice, so the backend hands the ears a copy
(ears.ref) of what the TV is about to play. Whatever is clearly louder than the prediction is somebody else.

    echo(t, band) = sum over the room's tail of  gain[band, delay] * voice(t - offset - delay, band)

The gains are learned from ZHUZHYK's own uninterrupted phrases and kept in data/ears/echo.json: the very first
phrases only teach, and nobody can interrupt him yet. How far his own voice strays from the prediction is measured
in every phrase too, and sets how clearly somebody must stand out; each false alarm raises it. The offset (TV start-up, buffers) and the overall loudness (the TV's volume) are found again
in every phrase.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np

log = logging.getLogger("ears.barge")

SR = 16000
N, HOP = 512, 160                        # 32 ms windows every 10 ms
EDGES = np.unique(np.geomspace(6, 160, 19).astype(int))   # 190 Hz .. 5 kHz
BANDS = len(EDGES) - 1
TAPS = np.array([-5, 0, 3, 6, 10, 15, 22, 30, 40])        # the tail, in hops; -5: the offset may be a bit off
FLOOR = 1e4                              # band power of a silent room
SMOOTH = 15                              # hops: 150 ms of somebody else before he stops
OFFSETS = (-20, 90)                      # where the voice may start, hops after the page's "speaking"
ALIGN_FIRST = 80                         # hops heard before the first alignment
ALIGN_EVERY = 25
MIN_CORR = 0.6
MIN_ROUGH = 0.35                         # with the crude first guess: worth fitting
LEARN_MIN = 250                          # hops: shorter phrases teach nothing
LESSONS = 4                              # phrases learned and measured before anybody may interrupt him
MIN_RMS = 120.0                          # quieter than this is never an interruption
_WIN = np.hanning(N).astype(np.float32)


def powers(x: np.ndarray) -> np.ndarray:
    """Band powers (hops, BANDS) of a signal in int16 units."""
    if len(x) < N:
        return np.zeros((0, BANDS))
    w = np.lib.stride_tricks.sliding_window_view(x, N)[::HOP] * _WIN
    p = np.abs(np.fft.rfft(w, axis=1)) ** 2
    return np.add.reduceat(p, EDGES[:-1], axis=1)[:, :BANDS] if EDGES[-1] >= p.shape[1] else \
        np.add.reduceat(p, EDGES, axis=1)[:, :BANDS]


class Stream:
    """Band powers of a signal that arrives in pieces."""

    def __init__(self) -> None:
        self.rest = np.zeros(0, dtype=np.float32)
        self.p = np.zeros((0, BANDS))

    def add(self, x: np.ndarray) -> None:
        self.rest = np.concatenate([self.rest, x.astype(np.float32)])
        q = powers(self.rest)
        if len(q):
            self.p = np.concatenate([self.p, q])
            self.rest = self.rest[len(q) * HOP:]


def tail(ref: np.ndarray, t0: int, t1: int, offset: int) -> np.ndarray:
    """The voice as every tap sees it at mic hops t0..t1: (hops, BANDS, TAPS)."""
    idx = np.arange(t0, t1)[:, None] - offset - TAPS[None, :]
    ok = (idx >= 0) & (idx < len(ref))
    if not len(ref):
        return np.zeros((t1 - t0, BANDS, len(TAPS)))
    return (ref[np.clip(idx, 0, len(ref) - 1)] * ok[:, :, None]).transpose(0, 2, 1)


class Barge:
    def __init__(self, path: Path | None, threshold_db: float = 4.2) -> None:
        self.path, self.threshold = path, threshold_db
        self.gains: np.ndarray | None = None     # (BANDS, TAPS)
        self.offset: int | None = None           # the usual offset, once learned
        self.phrases = 0
        self.strays: list[float] = []            # dB: his own voice over the prediction, the worst of each phrase
        self.alarm: float | None = None          # the last interruption, until it proves true or false
        self.ref = Stream()
        self.active = False
        self._load()
        self._reset(0.0)

    # ---- his voice, from the backend

    def ref_begin(self) -> None:
        self.ref = Stream()

    def ref_add(self, x: np.ndarray) -> None:
        self.ref.add(x)

    # ---- a phrase

    def _reset(self, extra_db: float) -> None:
        self.mic = Stream()
        self.limit = self.needed() + extra_db
        self.at: int | None = None     # this phrase's offset
        self.level = 1.0               # this phrase's loudness against the learned one
        self.corr = 0.0
        self.aligned_at = 0
        self.scores: list[float] = []
        self.rms: list[float] = []
        self.top = -9.0

    def start(self, strict: bool = False) -> bool:
        """The TV began to play the voice handed over last. False: there is no copy of it."""
        if strict and self.alarm is not None:   # he goes on after a false alarm: that was his own voice or a noise
            self._stray(self.alarm + 0.5)
            self._save()
        self.alarm = None
        self._reset(2.0 if strict else 0.0)
        self.active = len(self.ref.p) > 0
        return self.active

    def feed(self, frame: np.ndarray) -> bool:
        """20 ms from the microphone; True when somebody else is talking."""
        if not self.active:
            return False
        done = len(self.mic.p)
        self.mic.add(frame)
        now = len(self.mic.p)
        self.rms += [float(np.sqrt(np.mean(frame.astype(np.float64) ** 2)))] * (now - done)
        if self.gains is None or now <= done:
            return False
        if now >= ALIGN_FIRST and now - self.aligned_at >= ALIGN_EVERY and now <= 600:
            self._align(now)
        if self.at is None:
            return False
        first = len(self.scores)
        self.scores += list(self._score(first, now))   # the hops before the alignment are scored with it
        if len(self.scores) < SMOOTH:
            return False
        s = float(np.mean(self.scores[-SMOOTH:]))
        if now <= ALIGN_FIRST + 5 or float(np.mean(self.rms[-SMOOTH:])) <= MIN_RMS:
            return False
        self.top = max(self.top, s)
        if s <= self.limit or not self.ready:
            return False
        self.alarm = s
        return True

    @property
    def ready(self) -> bool:
        return self.phrases >= LESSONS and len(self.strays) >= LESSONS

    def needed(self) -> float:
        """How many dB somebody must stand out: never less than the setting, more in a room where he strays more."""
        return max(self.threshold, float(np.percentile(self.strays, 75)) + 1.0) if self.strays else self.threshold

    def _stray(self, db: float) -> None:
        self.strays = [*self.strays, round(float(db), 1)][-12:]

    def stop(self) -> tuple | None:
        """He finished by himself: what learn() needs, or None when the phrase teaches nothing."""
        was, self.active = self.active, False
        if not was:
            return None
        n = len(self.mic.p)
        if self.at is not None and n >= LEARN_MIN:
            self._stray(self.top)
        log.info("his phrase: %.1f s, most foreign %.1f dB of %.1f, offset %s, match %.2f, loudness %+.1f dB%s",
                 n * HOP / SR, self.top, self.limit, self.at, self.corr, 10 * np.log10(self.level),
                 "" if self.ready else f" (still learning: {self.phrases} learned, {len(self.strays)} measured of {LESSONS})")
        return (self.mic.p, self.ref.p) if n >= LEARN_MIN and len(self.ref.p) >= LEARN_MIN else None

    def abort(self) -> None:
        self.active = False

    # ---- the prediction

    def _echo(self, t0: int, t1: int, offset: int) -> np.ndarray:
        g = self.gains if self.gains is not None else default_gains()
        return np.einsum("tbk,bk->tb", tail(self.ref.p, t0, t1, offset), g)

    def _score(self, t0: int, t1: int) -> np.ndarray:
        echo = self._echo(t0, t1, self.at) * self.level + FLOOR
        return np.mean(np.clip(10 * np.log10((self.mic.p[t0:t1] + 1) / echo), -3, 15), axis=1)

    def _align(self, now: int) -> None:
        self.aligned_at = now
        lo, hi = OFFSETS
        if self.phrases >= 3 and self.offset is not None:
            lo, hi = max(lo, self.offset - 25), min(hi, self.offset + 25)
        t0 = max(0, now - 400)
        at, corr = best_offset(self.mic.p[t0:now], lambda o: self._echo(t0, now, o), lo, hi)
        self.corr = corr
        if corr < MIN_CORR:
            return
        self.at = at
        echo = self._echo(t0, now, at)
        loud = echo > FLOOR * 10
        if loud.sum() > 200:   # the median: a word from somebody else does not move it
            r = float(np.median(self.mic.p[t0:now][loud] / echo[loud]))
            self.level = float(np.clip(r, 0.03, 30))

    # ---- learning (a worker thread: about half a second of numpy)

    def learn(self, mic: np.ndarray, ref: np.ndarray) -> None:
        g0 = self.gains if self.gains is not None else default_gains()
        rough = 0.0
        for _ in range(3):   # the first guess of the room is crude: fit it, then look for the offset again with that
            at, corr = best_offset(mic, lambda o: np.einsum("tbk,bk->tb", tail(ref, 0, len(mic), o), g0), *OFFSETS)
            rough = rough or corr
            if corr >= MIN_CORR or corr < MIN_ROUGH:
                break
            g0 = fit(tail(ref, 0, len(mic), at), mic)
        if corr < MIN_CORR:
            log.info("this phrase teaches nothing (match %.2f, then %.2f at offset %d)", rough, corr, at)
            return
        a = tail(ref, 0, len(mic), at)
        half = len(mic) // 2   # learned from one half, does it foretell the other? (a fit alone matches anything)
        g = fit(a[:half], mic[:half])
        _, ahead = best_offset(mic[half:], lambda o: np.einsum("tbk,bk->tb", tail(ref, half, len(mic), o), g), at, at)
        if ahead < MIN_CORR:
            log.info("this phrase teaches nothing (match %.2f, %.2f ahead)", corr, ahead)
            return
        keep = np.ones(len(mic), dtype=bool)
        for _ in range(2):   # the second time without the moments that were not him
            g = fit(a[keep], mic[keep])
            s = np.mean(10 * np.log10((mic + 1) / (np.einsum("tbk,bk->tb", a, g) + FLOOR)), axis=1)
            keep = s < 3.0
            if keep.mean() < 0.6:
                log.info("somebody talked over this phrase: not learned")
                return
        if self.gains is not None:   # the same loudness as before, then a step towards the new room
            k = float(np.exp(np.median(np.log((g.sum(1) + 1e-9) / (self.gains.sum(1) + 1e-9)))))
            w = max(0.2, 1 / (self.phrases + 1))   # the plain average of the first ones
            g = (1 - w) * self.gains + w * g / k
        self.gains = g
        self.offset = at if self.offset is None else round(0.7 * self.offset + 0.3 * at)
        self.phrases += 1
        log.info("echo learned: %d phrases, offset %d, match %.2f", self.phrases, at, corr)
        self._save()

    def _load(self) -> None:
        try:
            d = json.loads(self.path.read_text(encoding="utf-8")) if self.path else {}
            g = np.array(d["gains"], dtype=float)
            if g.shape == (BANDS, len(TAPS)) and np.isfinite(g).all() and (g >= 0).all():
                self.gains, self.offset, self.phrases = g, int(d["offset"]), int(d["phrases"])
                self.strays = [float(x) for x in d.get("strays", [])][-12:]
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def _save(self) -> None:
        if not self.path:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"gains": np.round(self.gains, 7).tolist(), "offset": self.offset,
                                       "phrases": self.phrases, "strays": self.strays}), encoding="utf-8")
            tmp.replace(self.path)
        except OSError as e:
            log.warning("echo not saved: %s", e)


def default_gains() -> np.ndarray:
    return np.tile(np.exp(-np.maximum(TAPS, 0) / 8.0), (BANDS, 1)) * 0.2


def best_offset(mic: np.ndarray, echo, lo: int, hi: int) -> tuple[int, float]:
    """The offset at which the microphone's loudness follows the voice best, and how well (-1..1)."""
    m = np.log(mic.sum(1) + FLOOR * BANDS)
    m = m - m.mean()
    if m.std() < 0.1:
        return 0, 0.0

    def corr(o: int) -> float:
        e = np.log(echo(o).sum(1) + FLOOR * BANDS)
        e = e - e.mean()
        return float((m * e).mean() / (m.std() * e.std())) if e.std() > 0.1 else 0.0

    best = max(((corr(o), o) for o in range(lo, hi + 1, 4)), key=lambda c: c[0])
    best = max([best] + [(corr(o), o) for o in range(best[1] - 3, best[1] + 4)], key=lambda c: c[0])
    return best[1], best[0]


def fit(a: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Non-negative gains whose echo matches the microphone in proportion, quiet moments as well as loud ones."""
    g = np.full((a.shape[1], a.shape[2]), 1e-2)
    for _ in range(150):
        p = np.einsum("tbk,bk->tb", a, g) + FLOOR
        g *= np.einsum("tbk,tb->bk", a, y / p ** 2) / (np.einsum("tbk,tb->bk", a, 1 / p) + 1e-30)
    return g
