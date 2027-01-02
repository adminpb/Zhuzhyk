import io
import json
from subprocess import CompletedProcess
from unittest.mock import Mock

import pytest

from updater import updater


@pytest.fixture
def compose(monkeypatch):
    command = Mock(return_value=CompletedProcess([], 0))
    monkeypatch.setattr(updater, "compose", command)
    monkeypatch.setattr(updater, "SERVICES", ["backend", "voice"])
    monkeypatch.setattr(updater, "READY_TIMEOUT", 15)
    clock = Mock()
    clock.monotonic.return_value = 0

    def advance(seconds):
        clock.monotonic.return_value += seconds

    clock.sleep.side_effect = advance
    monkeypatch.setattr(updater, "time", clock)
    return command


def response(data):
    return io.BytesIO(json.dumps(data).encode())


def test_update_waits_for_both_services(monkeypatch, compose):
    replies = iter([
        (updater.HEALTH_URL, {"status": "ok", "version": "2.2.0"}),
        (updater.HEALTH_URL, {"status": "ok", "version": "2.3.0"}),
        (updater.VOICE_HEALTH_URL, {"ok": False}),
        (updater.HEALTH_URL, {"status": "ok", "version": "2.3.0"}),
        (updater.VOICE_HEALTH_URL, {"ok": True}),
    ])

    def fetch(url, timeout):
        expected, data = next(replies)
        assert url == expected
        return response(data)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fetch)
    assert updater.update("project", "/host", "2.3.0")
    assert next(replies, None) is None
    assert [call.args[2] for call in compose.call_args_list] == ["pull", "up"]


@pytest.mark.parametrize("backend, voice", [
    ({"status": "ok", "version": "2.2.0"}, True),
    ({"status": "starting", "version": "2.3.0"}, True),
    ({"status": "ok", "version": "2.3.0"}, False),
    (None, True),
])
def test_unconfirmed_update_times_out(monkeypatch, compose, backend, voice):
    def fetch(url, timeout):
        if url == updater.VOICE_HEALTH_URL:
            return response({"ok": voice})
        if backend is None:
            raise TimeoutError
        return response(backend)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fetch)
    monkeypatch.setattr(updater, "image_version", lambda project: "2.3.0")
    assert not updater.update("project", "/host", "2.3.0")
    assert updater.time.monotonic() == updater.READY_TIMEOUT


def test_backend_only_update_skips_voice(monkeypatch, compose):
    monkeypatch.setattr(updater, "SERVICES", ["backend"])
    fetch = Mock(return_value=response({"status": "ok", "version": "2.3.0"}))
    monkeypatch.setattr(updater.urllib.request, "urlopen", fetch)
    assert updater.update("project", "/host", "2.3.0")
    fetch.assert_called_once()


def test_once_rechecks_health_after_timeout_without_recreating(monkeypatch, compose, tmp_path):
    (tmp_path / "docker-compose.yml").touch()
    monkeypatch.setattr(updater, "PROJECT_DIR", str(tmp_path))
    monkeypatch.setattr(updater, "ONCE", True)
    monkeypatch.setattr(updater, "ENABLED", True)
    monkeypatch.setattr(updater, "TAG", "latest")
    monkeypatch.setenv("COMPOSE_PROJECT_NAME", "project")
    monkeypatch.setenv("HOST_PROJECT_DIR", "/host")
    monkeypatch.setattr(updater, "self_info", lambda: {})
    monkeypatch.setattr(updater, "latest_release", lambda: ("2.3.0", 600))
    monkeypatch.setattr(updater, "image_version", lambda project: "2.3.0")
    monkeypatch.setattr(updater, "update", Mock(return_value=False))
    live = Mock(side_effect=["2.2.0", None, "2.3.0", "2.3.0"])
    monkeypatch.setattr(updater, "backend_version", live)
    monkeypatch.setattr(updater, "voice_ready", Mock(side_effect=[False, True]))

    def sleep(seconds):
        if seconds == 86400:  # parked until the next start
            raise SystemExit

    updater.time.sleep.side_effect = sleep
    with pytest.raises(SystemExit):
        updater.main()
    assert live.call_count == 4
    updater.update.assert_called_once_with("project", "/host", "2.3.0")


def test_periodic_checks_continue_after_success(monkeypatch, compose, tmp_path):
    (tmp_path / "docker-compose.yml").touch()
    monkeypatch.setattr(updater, "PROJECT_DIR", str(tmp_path))
    monkeypatch.setattr(updater, "ONCE", False)
    monkeypatch.setattr(updater, "ENABLED", True)
    monkeypatch.setattr(updater, "TAG", "latest")
    monkeypatch.setenv("COMPOSE_PROJECT_NAME", "project")
    monkeypatch.setenv("HOST_PROJECT_DIR", "/host")
    monkeypatch.setattr(updater, "self_info", lambda: {})
    monkeypatch.setattr(updater, "latest_release", Mock(side_effect=[("2.4.0", 14400), ("2.4.1", 14400)]))
    monkeypatch.setattr(updater, "backend_version", lambda: "2.4.0")
    monkeypatch.setattr(updater, "voice_ready", lambda: True)
    monkeypatch.setattr(updater, "update", Mock(return_value=True))
    updater.time.sleep.side_effect = [None, None, SystemExit]
    with pytest.raises(SystemExit):
        updater.main()
    assert updater.time.sleep.call_args_list[1].args == (14400,)
    updater.update.assert_called_once_with("project", "/host", "2.4.1")
