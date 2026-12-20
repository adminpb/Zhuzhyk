"""The ReSpeaker USB Mic Array v2.0 (XMOS XVF3000) beyond its audio: the DSP settings and the direction of voice.

Its channel 0, the one ears records, is the chip's own processing of all four microphones (an adaptive
beamformer, noise suppression, gain control). Those settings live in the chip's RAM: after a power cycle it is
back to the factory ones, so ears writes its own every time it opens the microphone.

The chip also knows where a voice comes from (DOAANGLE, 0-359 degrees, in the plane of the board: it must lie
flat, the LED ring up). A sampler thread keeps the last few seconds of it, so a phrase gets its direction.

Control goes over USB vendor requests (the same ones as Seeed's tuning.py) to the "SEEED Control" interface.
On Windows that interface needs the libusb-win32 driver (Zadig) and pyusb; without them all this is off and ears
records as before.
"""

from __future__ import annotations

import logging
import math
import struct
import threading
import time
from collections import deque

log = logging.getLogger("ears.respeaker")

VID, PID = 0x2886, 0x0018

# name: (resource id, offset, type) - from Seeed's tuning.py (respeaker/usb_4_mic_array)
PARAMS = {
    "AGCONOFF": (19, 0, "int"),
    "AGCMAXGAIN": (19, 1, "float"),
    "AGCDESIREDLEVEL": (19, 2, "float"),
    "AGCGAIN": (19, 3, "float"),
    "CNIONOFF": (19, 5, "int"),
    "FREEZEONOFF": (19, 6, "int"),
    "STATNOISEONOFF": (19, 8, "int"),
    "NONSTATNOISEONOFF": (19, 11, "int"),
    "ECHOONOFF": (19, 14, "int"),
    "NLATTENONOFF": (19, 18, "int"),
    "TRANSIENTONOFF": (19, 29, "int"),
    "VOICEACTIVITY": (19, 32, "int"),
    "STATNOISEONOFF_SR": (19, 33, "int"),
    "NONSTATNOISEONOFF_SR": (19, 34, "int"),
    "HPFONOFF": (18, 27, "int"),
    "DOAANGLE": (21, 0, "int"),
}

# A quiet room: noise suppression only blurs the voice for Whisper, comfort noise gives it something to "hear"
# in the pauses, and echo suppression has no reference (the TV does not play through the array). The beamformer
# and the gain control stay on.
PRESETS = {
    "quiet": {
        "STATNOISEONOFF": 0, "NONSTATNOISEONOFF": 0, "STATNOISEONOFF_SR": 0, "NONSTATNOISEONOFF_SR": 0,
        "CNIONOFF": 0, "ECHOONOFF": 0, "TRANSIENTONOFF": 0, "NLATTENONOFF": 0, "AGCONOFF": 1, "FREEZEONOFF": 0,
    },
    "factory": {},   # leave the chip as it is
}

SAMPLE_S = 0.1    # direction samples: every 100 ms
KEEP_S = 30.0     # the longest phrase is 15 s


class ReSpeaker:
    def __init__(self) -> None:
        self.dev = None
        self.lock = threading.Lock()
        self.samples: deque[tuple[float, int, bool]] = deque(maxlen=int(KEEP_S / SAMPLE_S))
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._failed_once = False

    # ---- the USB control interface

    def connect(self) -> bool:
        try:
            import usb.core
            import usb.util
        except ImportError:
            if not self._failed_once:
                log.info("pyusb is not installed: the mic's DSP settings and voice direction are off")
                self._failed_once = True
            return False
        self._usb = usb
        try:
            self.dev = usb.core.find(idVendor=VID, idProduct=PID, backend=self._backend())
            if self.dev is not None:
                self.read("DOAANGLE")   # the control interface answers (its driver is there)
        except Exception as e:  # noqa: BLE001 - no libusb driver on "SEEED Control", the device gone...
            if not self._failed_once:
                log.info("mic control unavailable (%s): DSP settings and voice direction are off", e)
                self._failed_once = True
            self.dev = None
        return self.dev is not None

    def _backend(self):
        import sys
        if sys.platform != "win32":
            return None   # pyusb finds libusb-1.0 itself
        import usb.backend.libusb0
        import usb.backend.libusb1
        # Zadig's libusb-win32 driver installs libusb0.dll into System32
        return usb.backend.libusb0.get_backend() or usb.backend.libusb0.get_backend(
            find_library=lambda _: r"C:\Windows\System32\libusb0.dll") or usb.backend.libusb1.get_backend()

    def read(self, name: str) -> float:
        rid, off, typ = PARAMS[name]
        u = self._usb.util
        cmd = 0x80 | off | (0x40 if typ == "int" else 0)
        with self.lock:
            r = self.dev.ctrl_transfer(u.CTRL_IN | u.CTRL_TYPE_VENDOR | u.CTRL_RECIPIENT_DEVICE, 0, cmd, rid, 8, 1000)
        a, b = struct.unpack("ii", bytes(r))
        return a if typ == "int" else a * (2.0 ** b)

    def write(self, name: str, value: float) -> None:
        rid, off, typ = PARAMS[name]
        u = self._usb.util
        payload = struct.pack("iii", off, int(value), 1) if typ == "int" else struct.pack("ifi", off, float(value), 0)
        with self.lock:
            self.dev.ctrl_transfer(u.CTRL_OUT | u.CTRL_TYPE_VENDOR | u.CTRL_RECIPIENT_DEVICE, 0, 0, rid, payload, 1000)

    def apply(self, preset: str) -> None:
        values = PRESETS.get(preset)
        if values is None:
            log.warning("unknown EARS_DSP preset %r: the mic keeps its settings", preset)
            return
        wrong = []
        for k, v in values.items():
            self.write(k, v)
            if self.read(k) != v:
                wrong.append(k)
        if wrong:
            log.warning("mic DSP %s: these did not take: %s", preset, ", ".join(wrong))
        else:
            log.info("mic DSP: %s (%d settings)", preset, len(values))

    # ---- the direction of voice

    def start(self) -> None:
        self._stop.clear()
        self._thread = threading.Thread(target=self._sample, name="respeaker-doa", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1)
        self._thread = None
        self.samples.clear()

    def _sample(self) -> None:
        errors = 0
        while not self._stop.wait(SAMPLE_S):
            try:
                self.samples.append((time.monotonic(), int(self.read("DOAANGLE")), bool(self.read("VOICEACTIVITY"))))
                errors = 0
            except Exception as e:  # noqa: BLE001
                errors += 1
                if errors == 10:
                    log.info("voice direction: the mic stopped answering (%s)", e)
                time.sleep(1)

    def direction(self, t0: float, t1: float) -> int | None:
        """The direction a phrase (monotonic t0..t1) came from: the circular mean of the samples where the chip
        heard a voice (all samples when it heard none); None without samples."""
        span = [(a, v) for t, a, v in list(self.samples) if t0 <= t <= t1]
        angles = [a for a, v in span if v] or [a for a, _ in span]
        if not angles:
            return None
        x = sum(math.cos(math.radians(a)) for a in angles)
        y = sum(math.sin(math.radians(a)) for a in angles)
        return round(math.degrees(math.atan2(y, x))) % 360


def parse_range(spec: str) -> tuple[int, int] | None:
    """'130-185' -> (130, 185); '330-20' wraps through 0; '' -> None."""
    spec = spec.strip()
    if not spec:
        return None
    try:
        a, b = (int(x) % 360 for x in spec.split("-", 1))
    except ValueError:
        log.warning("EARS_TV_DOA must look like 130-185, got %r: ignored", spec)
        return None
    return a, b


def in_range(angle: int, r: tuple[int, int]) -> bool:
    a, b = r
    return a <= angle <= b if a <= b else (angle >= a or angle <= b)
