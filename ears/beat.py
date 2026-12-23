"""The beat of the song in the room: tempo and the moment of the last beat, from the microphone. Жужик dances to it
(android DanceOverlay.kt), and one day the LED strip will too. Only loudness changes are looked at; no sound is kept."""

from __future__ import annotations

import numpy as np

SR = 16000
HOP, WIN = 160, 512            # 100 looks a second
RATE = SR / HOP
KEEP = 1000                    # the last 10 s
NEED = 500                     # nothing to say before 5 s
SLOW, FAST = 65, 170           # beats a minute
LOW = 10                       # spectrum bins up to 300 Hz: the drum and the bass, which are on the beat; hats are between


class Beat:
    def __init__(self) -> None:
        self._win = np.hanning(WIN).astype(np.float32)
        self.reset()

    def reset(self) -> None:
        self._tail = np.zeros(WIN - HOP, dtype=np.float32)
        self._prev: np.ndarray | None = None
        self.jumps = np.zeros((0, 2), dtype=np.float32)    # how much louder it got, 100 times a second: everything, the lows
        self.bpm = 0.0

    def feed(self, frame: np.ndarray) -> None:
        """Any whole number of HOPs of 16 kHz int16."""
        x = np.concatenate([self._tail, frame.astype(np.float32) / 32768])
        self._tail = x[-(WIN - HOP):]
        w = np.lib.stride_tricks.sliding_window_view(x, WIN)[::HOP] * self._win
        s = np.log1p(100 * np.abs(np.fft.rfft(w, axis=1)))
        before = np.vstack([self._prev if self._prev is not None else s[:1], s[:-1]])
        self._prev = s[-1:]
        up = np.maximum(0, s - before)
        self.jumps = np.concatenate([self.jumps, np.stack([up.sum(1), up[:, 1:LOW].sum(1)], 1)])[-KEEP:]

    @staticmethod
    def _hits(x: np.ndarray) -> np.ndarray:
        o = np.maximum(x - np.convolve(x, np.ones(51) / 51, "same"), 0)
        return np.convolve(o, [0.25, 0.5, 0.25], "same") / (o.mean() + 1e-6)

    def read(self) -> dict[str, float | bool] | None:
        """{bpm, age: seconds since the last beat, sure: 0..1, calm}; None while there is no clear beat."""
        if len(self.jumps) < NEED:
            return None
        o, low = (self._hits(self.jumps[:, i]) for i in (0, 1))
        n = len(o)
        z = o - o.mean()
        r = np.fft.irfft(np.abs(np.fft.rfft(z, 2 * n)) ** 2)[:n]
        if r[0] <= 0:
            return None
        r = r / r[0] * n / np.maximum(n - np.arange(n), 1)
        at = lambda lag: np.interp(lag, np.arange(n), r)   # noqa: E731
        bpm = np.arange(SLOW, FAST, 0.25)
        lag = 60 * RATE / bpm
        # a real beat repeats after two and four as well; dances live around 110
        score = (at(lag) + 0.7 * at(2 * lag) + 0.5 * at(4 * lag)) * np.exp(-0.5 * (np.log2(bpm / 110) / 0.7) ** 2)
        if self.bpm:   # the same song: do not hop between a tempo and its double
            score = score * (1 + 0.25 * np.exp(-0.5 * ((bpm - self.bpm) / 2) ** 2))
        best = float(bpm[int(score.argmax())])
        sure = float(np.clip(at(60 * RATE / best), 0, 1))
        if sure < 0.12:
            return None
        self.bpm = best
        # where on that grid the hits are, the latest ones counting most
        step = 60 * RATE / best
        shifts = np.arange(0, step, 0.5)
        k = np.arange(int((n - step) // step))
        hits = [float((np.interp(n - 1 - s - k * step, np.arange(n), low + 0.25 * o) * 0.92 ** k).sum()) for s in shifts]
        age = float(shifts[int(np.argmax(hits))]) / RATE
        return {"bpm": round(best, 1), "age": round(age + WIN / 2 / SR, 3), "sure": round(sure, 2), "calm": best < 92}
