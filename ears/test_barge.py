"""Run: ears\\.venv\\Scripts\\python -m pytest ears/test_barge.py   (synthetic voices, no microphone)"""

import numpy as np

import barge
from barge import SR, Barge


def talk(seconds, seed, loud=3000.0):
    """Something like speech: syllables of filtered noise with pauses."""
    r = np.random.default_rng(seed)
    n = int(seconds * SR)
    f = np.fft.rfft(r.normal(size=n))
    hz = np.arange(len(f)) * SR / n
    out = np.zeros(n)
    for lo, hi in ((200, 700), (700, 1800), (1800, 4000)):
        env = np.repeat(r.gamma(0.8, 1.0, int(seconds * 7) + 2), SR // 7)[:n]
        env = np.convolve(env, np.hanning(800) / 400, "same")
        out += np.fft.irfft(f * ((hz >= lo) & (hz < hi)), n) * env
    return out / np.sqrt(np.mean(out ** 2)) * loud


def room(x, seed=1, delay=0.25, gain=0.5):
    """The TV and the room: later, reverberant, its phase scrambled."""
    r = np.random.default_rng(seed)
    n = int(0.35 * SR)
    h = r.normal(size=n) * np.exp(-np.arange(n) / (0.06 * SR))
    h /= np.sqrt(np.sum(h ** 2))
    m = 1 << int(np.ceil(np.log2(len(x) + n)))
    y = np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(h, m), m)[:len(x)]
    y = np.concatenate([np.zeros(int(delay * SR)), y * gain, np.zeros(SR // 2)])
    return y + np.random.default_rng(9).normal(scale=8, size=len(y))


def play(b, voice, mic, strict=False):
    """Plays one phrase; the second at which somebody was heard, or None."""
    b.ref_begin()
    b.ref_add(voice)
    assert b.start(strict)
    for i in range(0, len(mic) - 320, 320):
        if b.feed(np.clip(mic[i:i + 320], -32767, 32767).astype(np.int16)):
            return i / SR
    return None


def taught(tmp_path):
    b = Barge(tmp_path / "echo.json")
    for s in range(6):
        v = talk(7, s)
        assert play(b, v, room(v)) is None
        b.learn(*b.stop())
    assert b.gains is not None and b.phrases == 6 and b.ready
    return b


def test_his_own_voice_does_not_stop_him_even_louder_or_quieter(tmp_path):
    b = taught(tmp_path)
    for s, gain in ((10, 0.5), (11, 0.2), (12, 1.2), (13, 0.5)):
        v = talk(8, s)
        assert play(b, v, room(v, gain=gain)) is None


def test_somebody_else_stops_him_soon(tmp_path):
    b = taught(tmp_path)
    for s in (20, 21, 22):
        v = talk(8, s)
        mic = room(v)
        at = 4.0
        other = talk(2, 100 + s, loud=1500)
        mic[int(at * SR):int(at * SR) + len(other)] += other
        heard = play(b, v, mic)
        assert heard is not None and at <= heard < at + 0.8


def test_what_he_learned_survives_a_restart_and_a_broken_file_does_not_matter(tmp_path):
    b = taught(tmp_path)
    again = Barge(tmp_path / "echo.json")
    assert again.phrases == 6 and again.strays == b.strays and np.allclose(again.gains, b.gains, atol=1e-6)
    (tmp_path / "echo.json").write_text("{", encoding="utf-8")
    assert Barge(tmp_path / "echo.json").gains is None


def test_nobody_stops_him_while_the_ears_still_learn():
    b = Barge(None)
    v = talk(7, 60)
    play(b, v, room(v))
    b.learn(*b.stop())
    mic = room(v)
    mic[3 * SR:5 * SR] += talk(2, 61, loud=4000)
    assert play(b, v, mic) is None and b.top > b.limit


def test_a_false_alarm_makes_the_ears_stricter(tmp_path):
    b = taught(tmp_path)
    before = b.needed()
    for _ in range(4):
        b.alarm = 9.0
        b.start(strict=True)
    assert b.needed() > before + 2


def test_a_room_unlike_the_first_guess_is_learned_too():
    b = Barge(None)
    for s in range(2):
        v = talk(8, 40 + s)
        f = np.fft.rfft(v)   # a TV that is all treble, a long echo
        hz = np.arange(len(f)) * SR / len(v)
        mic = room(np.fft.irfft(f * np.clip((hz / 1500) ** 2, 0.01, 4), len(v)), seed=5, delay=0.6)
        play(b, v, mic)
        b.active = True
        b.learn(*b.stop())
    assert b.phrases == 2


def test_a_phrase_he_never_said_teaches_nothing():
    b = Barge(None)
    play(b, talk(8, 50), room(talk(8, 51)))
    b.learn(*b.stop())
    assert b.gains is None


def test_nothing_happens_without_a_copy_of_his_voice():
    b = Barge(None)
    assert not b.start() and not b.feed(np.full(320, 9000, dtype=np.int16)) and b.stop() is None


def test_pieces_give_the_same_powers_as_the_whole():
    x = talk(1, 5).astype(np.float32)
    s = barge.Stream()
    for i in range(0, len(x), 333):
        s.add(x[i:i + 333])
    whole = barge.powers(x)
    assert np.allclose(s.p, whole[:len(s.p)], rtol=1e-3) and len(whole) - len(s.p) <= 1
