import pytest


@pytest.fixture(autouse=True)
def _no_real_weather(monkeypatch):
    """Tests never reach Open-Meteo, NTP servers or saved weather / alarm files unless a test asks explicitly."""
    monkeypatch.setenv("WEATHER_LAT", "0")
    monkeypatch.setenv("WEATHER_FILE", "")
    monkeypatch.setenv("ALARM_FILE", "")
    monkeypatch.setenv("MUSIC_FILE", "")
    monkeypatch.setenv("NTP_SERVERS", "")
    monkeypatch.setenv("HA_TOKEN", "")   # no Home Assistant unless a test brings its own
