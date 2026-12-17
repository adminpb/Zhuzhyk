"""Exact time: a tiny SNTP client (RFC 4330) that keeps a correction for the PC clock.

The PC clock may drift; the alarm clock, the date in Claude's context and the TV's clock must not.
`now_ms()` is the system time plus the last measured offset and never touches the network: the offset is
refreshed in the background (at start, then hourly; after a failure again in five minutes, the old offset
kept meanwhile). Without any answer yet the offset is 0, i.e. the system clock as is.

Each refresh asks up to three servers at once and takes the median offset of the good answers (a reply that
took over a second is not trusted), so one wrong server cannot move the clock.
"""

from __future__ import annotations

import asyncio
import logging
import statistics
import struct
import time
from typing import Awaitable, Callable

log = logging.getLogger("shushyk.ntp")

NTP_EPOCH = 2_208_988_800      # seconds from 1900-01-01 (NTP) to 1970-01-01 (Unix)
PORT = 123
SAMPLES = 3                    # good answers wanted per refresh
MAX_DELAY = 1.0                # seconds of round trip above which an answer is not trusted
QUERY_TIMEOUT = 2.0
RETRY_SECONDS = 300            # after a refresh with no good answer


def to_ntp(t: float) -> bytes:
    """Unix seconds -> 64-bit NTP timestamp."""
    secs = int(t // 1)
    frac = int((t - secs) * 2 ** 32) & 0xFFFFFFFF
    return struct.pack("!II", (secs + NTP_EPOCH) & 0xFFFFFFFF, frac)


def from_ntp(b: bytes) -> float:
    """64-bit NTP timestamp -> Unix seconds (era 1 after the 2036 rollover is handled)."""
    secs, frac = struct.unpack("!II", b)
    if secs < 0x80000000:       # high bit clear: past 2036-02-07, the next era
        secs += 2 ** 32
    return secs - NTP_EPOCH + frac / 2 ** 32


def request(t0: float) -> bytes:
    """A client request: LI 0, version 3, mode 3, our send time as the transmit timestamp."""
    return b"\x1b" + bytes(39) + to_ntp(t0)


def parse(data: bytes, t0: float, t3: float, sent: bytes | None = None) -> tuple[float, float]:
    """(offset, delay) in seconds from a server answer; ValueError for anything not usable.

    t0 = our send time, t1 = server receive, t2 = server transmit, t3 = our receive time.
    offset = ((t1 - t0) + (t2 - t3)) / 2, delay = (t3 - t0) - (t2 - t1).
    """
    if len(data) < 48:
        raise ValueError("short packet")
    li, mode, stratum = data[0] >> 6, data[0] & 0x7, data[1]
    if mode != 4:
        raise ValueError("not a server answer")
    if li == 3 or not 1 <= stratum <= 15:      # stratum 0 = kiss-o'-death, LI 3 = server not synchronized
        raise ValueError("server not synchronized")
    if sent is not None and data[24:32] != sent:
        raise ValueError("answer to another request")
    if data[40:48] == bytes(8):
        raise ValueError("empty transmit timestamp")
    t1, t2 = from_ntp(data[32:40]), from_ntp(data[40:48])
    offset = ((t1 - t0) + (t2 - t3)) / 2
    delay = (t3 - t0) - (t2 - t1)
    return offset, delay


class _Answer(asyncio.DatagramProtocol):
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.fut: asyncio.Future = loop.create_future()

    def datagram_received(self, data: bytes, addr) -> None:
        if not self.fut.done():
            self.fut.set_result((data, time.time()))

    def error_received(self, exc: Exception) -> None:
        if not self.fut.done():
            self.fut.set_exception(exc)

    def connection_lost(self, exc: Exception | None) -> None:
        if not self.fut.done():
            self.fut.set_exception(exc or ConnectionError("closed"))


def _host_port(server: str) -> tuple[str, int]:
    host, sep, port = server.rpartition(":")
    if sep and port.isdigit() and host and "]" not in port:
        return host.strip("[]"), int(port)
    return server.strip("[]"), PORT


async def query(server: str, timeout: float = QUERY_TIMEOUT) -> tuple[float, float]:
    """Asks one server ("host" or "host:port"); returns (offset, delay) in seconds."""
    host, port = _host_port(server)
    loop = asyncio.get_running_loop()
    transport, proto = await asyncio.wait_for(
        loop.create_datagram_endpoint(lambda: _Answer(loop), remote_addr=(host, port)), timeout)
    try:
        t0 = time.time()
        packet = request(t0)
        transport.sendto(packet)
        data, t3 = await asyncio.wait_for(proto.fut, timeout)
        return parse(data, t0, t3, packet[40:48])
    finally:
        transport.close()


Query = Callable[[str], Awaitable[tuple[float, float]]]


class Ntp:
    def __init__(self, settings, query_fn: Query | None = None) -> None:
        self.servers = [s.strip() for s in (settings.ntp_servers or "").split(",") if s.strip()]
        self._query = query_fn or query
        self.offset_ms = 0.0
        self.synced = False
        self.server = ""
        self.checked = 0           # epoch ms of the last good sync

    @property
    def enabled(self) -> bool:
        return bool(self.servers)

    def now_ms(self) -> int:
        """NTP-corrected epoch milliseconds (the system clock until the first good sync)."""
        return int(time.time() * 1000 + self.offset_ms)

    def status(self) -> dict:
        return {"synced": self.synced, "offset_ms": round(self.offset_ms, 1), "server": self.server,
                "checked": self.checked}

    async def _ask(self, server: str) -> tuple[str, float, float] | None:
        try:
            offset, delay = await self._query(server)
        except Exception as e:  # noqa: BLE001 - one silent server is normal
            log.debug("ntp %s: %s", server, e)
            return None
        if not 0 <= delay <= MAX_DELAY:
            log.debug("ntp %s: delay %.3fs, ignored", server, delay)
            return None
        return server, offset, delay

    async def refresh(self) -> bool:
        """Measures the offset again; False (the last offset kept) when no server gave a good answer."""
        if not self.enabled:
            return False
        good: list[tuple[str, float, float]] = []
        rest = list(self.servers)
        while rest and len(good) < SAMPLES:
            batch, rest = rest[: SAMPLES - len(good)], rest[SAMPLES - len(good):]
            answers = await asyncio.gather(*(self._ask(s) for s in batch))
            good += [a for a in answers if a]
        if not good:
            log.warning("ntp: no server answered, keeping offset %.1f ms", self.offset_ms)
            return False
        median = statistics.median(a[1] for a in good)
        server, offset, _ = min(good, key=lambda a: abs(a[1] - median))
        before = self.offset_ms
        self.offset_ms = median * 1000.0
        self.synced, self.server = True, server
        self.checked = self.now_ms()
        if abs(self.offset_ms - before) > 500 or not before:
            log.info("ntp: clock offset %+.1f ms (%d answers, %s)", self.offset_ms, len(good), server)
        return True
