import numpy as np
import pytest

from beat import SR, Beat


def song(bpm: float, seconds: float, start: float = 0.0, noise: float = 0.01) -> np.ndarray:
    """Drums on every beat (the last one is known), quieter hats between, over noise."""
    rng = np.random.default_rng(1)
    x = rng.normal(0, noise, int(seconds * SR))
    hit = np.exp(-np.arange(1600) / 250) * np.sin(np.arange(1600) * 2 * np.pi * 90 / SR)
    hat = np.exp(-np.arange(400) / 60) * rng.normal(0, 1, 400)
    t, step = start, 60 / bpm
    while t < seconds:
        for at, w in ((t, 0.5 * hit), (t + step / 2, 0.06 * hat)):
            i = int(at * SR)
            if i + len(w) < len(x):
                x[i:i + len(w)] += w
        t += step
    return (np.clip(x, -1, 1) * 32767).astype(np.int16)


def hear(x: np.ndarray) -> Beat:
    b = Beat()
    for i in range(0, len(x) - 319, 320):
        b.feed(x[i:i + 320])
    return b


@pytest.mark.parametrize("bpm", [76, 107.7, 128, 150])
def test_tempo_and_the_moment_of_the_beat(bpm):
    got = hear(song(bpm, 12, 0.3)).read()
    assert got["bpm"] == pytest.approx(bpm, abs=1)
    step = 60 / bpm
    want = (12 - 0.3) % step
    off = (got["age"] - want + step / 2) % step - step / 2
    assert abs(off) < 0.05
    assert got["calm"] == (bpm < 92)


def test_noise_and_silence_have_no_beat():
    assert hear(np.zeros(12 * SR, np.int16)).read() is None
    assert hear(np.random.default_rng(2).normal(0, 900, 12 * SR).astype(np.int16)).read() is None
    assert hear(song(120, 3)).read() is None      # too early to tell
