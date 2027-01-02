from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.devices import Devices, DEVICE_SECONDS, INVITE_SECONDS, link
from app.main import create_app
from test_api import FakeBrain, TOKEN


@pytest.fixture
def settings(tmp_path):
    return Settings(_env_file=None, zhuzhyk_token=TOKEN, serve_frontend=False, weather_lat=0, ntp_servers="",
                    memory_path=str(tmp_path / "people.json"), alarm_file="")


def test_only_one_scan_wins_and_no_cleartext_credentials_are_persisted(settings):
    devices = Devices(settings)
    key, code = devices.issue("Phone")
    with ThreadPoolExecutor(4) as pool:
        tokens = [t for t in pool.map(devices.redeem, [code] * 4) if t]
    assert len(tokens) == 1
    token = tokens[0]
    stored = devices.path.read_bytes()
    assert code.encode() not in stored and token.encode() not in stored and TOKEN.encode() not in stored
    assert Devices(settings).role(token) == "browser"
    assert Devices(settings.model_copy(update={"zhuzhyk_token": "rotated-test-token"})).role(token) is None
    assert devices.active()[0][:3] == (key, "Phone", "browser")
    assert devices.revoke(key) and devices.role(token) is None and not devices.revoke(key)


def test_invitations_and_devices_expire(settings):
    devices = Devices(settings)
    with patch("app.devices.time.time", return_value=100):
        _, code = devices.issue("Phone")
        _, tv = devices.issue("TV", tv=True)
    with patch("app.devices.time.time", return_value=100 + INVITE_SECONDS):
        assert not devices.redeem(code) and devices.role(tv) == "tv"
    with patch("app.devices.time.time", return_value=100 + DEVICE_SECONDS):
        assert not devices.role(tv) and devices.active() == []


def test_pairing_requires_secure_transport_and_rejects_replays(settings):
    devices = Devices(settings)
    _, code = devices.issue("Phone")
    app = create_app(settings, brain=FakeBrain())
    with TestClient(app, base_url="https://home.test") as client:
        assert client.post("http://home.test/api/pair", content=code).status_code == 403
        invalid = client.post("/api/pair", content=code * 2)
        assert invalid.status_code == 401 and code not in invalid.text
        response = client.post("/api/pair", content=code)
        assert response.headers["cache-control"] == "no-store"
        token = response.json()["token"]
        assert client.post("/api/pair", content=code).status_code == 401
        auth = {"Authorization": "Bearer " + token}
        assert client.get("/api/config", headers=auth).status_code == 200
        assert client.get("http://home.test/api/config", headers=auth).status_code == 401
        assert client.get("/api/config", headers={"Authorization": "Bearer " + code}).status_code == 401
        assert client.delete("/api/pair", headers={"Authorization": "Bearer " + TOKEN}).status_code == 403
        assert client.delete("/api/pair", headers=auth).status_code == 200
        assert client.get("/api/config", headers=auth).status_code == 401


def test_revocation_closes_socket_and_preserves_other_devices(settings):
    devices = Devices(settings)
    key, code = devices.issue("Phone")
    token = devices.redeem(code)
    _, tv = devices.issue("TV", tv=True)
    app = create_app(settings, brain=FakeBrain())
    with TestClient(app, base_url="https://home.test") as client:
        with client.websocket_connect("wss://home.test/ws?auth=device&client=browser") as ws:
            ws.send_text(token)
            assert ws.receive_json()["type"] == "session.ready"
            assert ws.receive_json()["type"] == "alarm.update"
            assert ws.receive_json()["type"] == "output.primary"
            ws.send_json({"type": "mic.listen"})
            assert ws.receive_json()["payload"]["code"] == "forbidden"
            assert devices.revoke(key)
            ws.send_json({"type": "ping"})
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_json()
            assert closed.value.code == 4401
        for value, status in ((token, 401), (tv, 200), (TOKEN, 200)):
            assert client.get("/api/config", headers={"Authorization": "Bearer " + value}).status_code == status


def test_device_credentials_never_admit_the_wrong_role_or_plaintext_ws(settings):
    devices = Devices(settings)
    _, code = devices.issue("Phone")
    token = devices.redeem(code)
    app = create_app(settings, brain=FakeBrain())
    with TestClient(app) as client:
        for url in ("ws://home.test/ws?auth=device&client=browser", "wss://home.test/ws?auth=device&client=tv",
                    f"wss://home.test/ws?token={token}", f"wss://home.test/ws/ears?token={token}"):
            with pytest.raises(WebSocketDisconnect):
                with client.websocket_connect(url) as ws:
                    ws.send_text(token)
                    ws.receive_json()


def test_qr_has_only_a_fragment_and_trusted_transport():
    assert link("https://home.test:8443", "abc") == "https://home.test:8443/#pair=abc"
    assert link("http://localhost:8000", "abc").endswith("/#pair=abc")
    for origin in ("http://home.test", "https://user@home.test", "https://home.test/path",
                   "https://home.test?q=1", "https://home.test/#bad", "ftp://localhost"):
        with pytest.raises(ValueError):
            link(origin, "abc")


def test_command_line_invitation_prints_a_qr_and_the_list_hides_secrets(settings, monkeypatch, capsys):
    from app import devices

    monkeypatch.setattr(devices, "get_settings", lambda: settings)
    monkeypatch.setattr("sys.argv", ["app.devices", "invite", "Phone", "https://home.test"])
    devices.main()
    output = capsys.readouterr().out
    assert len(output.splitlines()) > 10 and TOKEN not in output
    code = output.split("https://home.test/#pair=")[1].strip()
    assert Devices(settings).redeem(code)
    monkeypatch.setattr("sys.argv", ["app.devices", "list"])
    devices.main()
    listing = capsys.readouterr().out
    assert "Phone" in listing and "zd_" not in listing and "zp_" not in listing
