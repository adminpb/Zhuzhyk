import asyncio
import struct
import time

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.ntp import Ntp, from_ntp, parse, query, request, to_ntp

from test_api import AUTH, TOKEN, FakeBrain


def _answer(t0: float, t1: float, t2: float, originate: bytes | None = None, mode=4, stratum=2, li=0) -> bytes:
    head = bytes([(li << 6) | (4 << 3) | mode, stratum, 6, 0xEC]) + bytes(20)          # ...root delay/disp/ref id
    return head + (originate if originate is not None else to_ntp(t0)) + to_ntp(t1) + to_ntp(t2)


def test_timestamps_round_trip_and_survive_the_2036_rollover():
    t = 1_797_500_000.123456
    assert abs(from_ntp(to_ntp(t)) - t) < 1e-6
    after = 2_085_978_496 + 100.5                  # 2036-02-07 06:28:16 UTC + 100.5 s: NTP seconds wrap to ~100
    assert abs(from_ntp(to_ntp(after)) - after) < 1e-6
    req = request(t)
    assert len(req) == 48 and req[0] == 0x1B and req[40:48] == to_ntp(t)


def test_offset_and_delay_from_a_crafted_answer():
    t0 = 1_797_500_000.0
    # the server clock is 5 s ahead; 0.1 s each way on the wire, 0.1 s inside the server
    t1, t2, t3 = t0 + 0.1 + 5.0, t0 + 0.2 + 5.0, t0 + 0.3
    offset, delay = parse(_answer(t0, t1, t2), t0, t3, to_ntp(t0))
    assert offset == pytest.approx(5.0, abs=1e-6) and delay == pytest.approx(0.2, abs=1e-6)


@pytest.mark.parametrize("packet", [
    _answer(1.8e9, 1.8e9, 1.8e9, mode=3),                       # a client packet, not an answer
    _answer(1.8e9, 1.8e9, 1.8e9, stratum=0),                    # kiss-o'-death
    _answer(1.8e9, 1.8e9, 1.8e9, li=3),                         # server not synchronized
    _answer(1.8e9, 1.8e9, 1.8e9, originate=to_ntp(1.7e9)),      # answers someone else's request
    b"\x24" * 20,                                               # truncated
])
def test_bad_answers_are_refused(packet):
    with pytest.raises(ValueError):
        parse(packet, 1.8e9, 1.8e9 + 0.01, to_ntp(1.8e9))


def test_query_over_a_real_udp_socket():
    """A fake NTP server on 127.0.0.1 whose clock runs 3 s ahead."""

    class FakeServer(asyncio.DatagramProtocol):
        def connection_made(self, transport):
            self.transport = transport

        def datagram_received(self, data, addr):
            assert len(data) == 48 and data[0] & 7 == 3
            now = time.time() + 3.0
            self.transport.sendto(bytes([0x24, 1, 6, 0xEC]) + bytes(20) + data[40:48] + to_ntp(now) + to_ntp(now),
                                  addr)

    async def run():
        loop = asyncio.get_running_loop()
        transport, _ = await loop.create_datagram_endpoint(FakeServer, local_addr=("127.0.0.1", 0))
        port = transport.get_extra_info("sockname")[1]
        try:
            return await query(f"127.0.0.1:{port}", timeout=2.0)
        finally:
            transport.close()

    offset, delay = asyncio.run(run())
    assert offset == pytest.approx(3.0, abs=0.05) and 0 <= delay < 0.5


def _ntp(answers):
    async def fake(server):
        a = answers[server]
        if isinstance(a, Exception):
            raise a
        return a
    return Ntp(Settings(zhuzhyk_token=TOKEN, ntp_servers=",".join(answers)), query_fn=fake)


def test_median_of_three_ignores_an_outlier_and_slow_answers():
    n = _ntp({"a": (0.50, 0.02), "b": (0.52, 0.03), "c": (30.0, 0.05), "d": (0.9, 0.01)})
    assert asyncio.run(n.refresh()) is True
    assert n.offset_ms == pytest.approx(520.0) and n.server == "b" and n.synced
    assert n.status()["offset_ms"] == 520.0 and n.status()["checked"] > 0
    assert abs(n.now_ms() - (time.time() * 1000 + 520)) < 50

    # c is too slow to trust and b is down: d is asked instead, the median of a, d is used
    n = _ntp({"a": (0.50, 0.02), "b": OSError("unreachable"), "c": (30.0, 1.5), "d": (0.70, 0.01)})
    assert asyncio.run(n.refresh()) is True
    assert n.offset_ms == pytest.approx(600.0)


def test_unreachable_servers_fall_back_to_the_system_clock_and_keep_the_last_offset():
    n = _ntp({"a": OSError("no network"), "b": TimeoutError()})
    assert asyncio.run(n.refresh()) is False
    assert n.status() == {"synced": False, "offset_ms": 0.0, "server": "", "checked": 0}
    assert abs(n.now_ms() - time.time() * 1000) < 50

    good = _ntp({"a": (2.0, 0.01)})
    asyncio.run(good.refresh())
    good._query = _ntp({"a": OSError("gone")})._query
    assert asyncio.run(good.refresh()) is False
    assert good.synced and good.offset_ms == 2000.0          # the last good offset stays

    off = Ntp(Settings(zhuzhyk_token=TOKEN, ntp_servers=""))
    assert off.enabled is False and asyncio.run(off.refresh()) is False


def test_time_ping_pong_over_the_websocket_and_api_time():
    app = create_app(Settings(zhuzhyk_token=TOKEN, serve_frontend=False), brain=FakeBrain())
    with TestClient(app) as c:
        app.state.ntp.offset_ms, app.state.ntp.synced = 60_000.0, True      # the PC clock is a minute behind
        with c.websocket_connect(f"/ws?token={TOKEN}") as ws:
            assert ws.receive_json()["type"] == "session.ready"
            assert ws.receive_json()["type"] == "alarm.update"
            t0 = int(time.time() * 1000) - 12345
            ws.send_json({"type": "time.ping", "id": "t1", "payload": {"t0": t0}})
            pong = ws.receive_json()
            assert pong["type"] == "time.pong" and pong["id"] == "t1" and pong["v"] == 1
            assert pong["payload"]["t0"] == t0
            assert abs(pong["payload"]["server_time"] - (time.time() * 1000 + 60_000)) < 1000
        t = c.get("/api/time", headers=AUTH).json()
        assert t["ntp"]["synced"] is True and t["ntp"]["offset_ms"] == 60000.0
        assert abs(t["server_time"] - (time.time() * 1000 + 60_000)) < 1000
        assert app.state.alarm.payload()["server_time"] - time.time() * 1000 > 59_000   # alarm uses NTP time too


def test_struct_layout_of_the_request_is_standard():
    t = 1_797_500_000.5
    secs, frac = struct.unpack("!II", request(t)[40:48])
    assert secs == int(t) + 2_208_988_800 and frac == 2 ** 31
