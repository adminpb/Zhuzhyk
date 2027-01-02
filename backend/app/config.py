import logging
from functools import lru_cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

log = logging.getLogger("zhuzhyk.config")

DEFAULT_TIMEZONE = "Europe/Kyiv"
# Languages the whole chain handles (speech recognition, Claude, the ElevenLabs voice, the TV's own voice).
# The TV's settings offer these; Whisper and Claude understand many more, set any ISO 639-1 code if you like.
LANGUAGES = ("uk", "en", "de", "pl")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="", extra="ignore")

    # Shared secret the TV and the test page send. Required: the server refuses to start without it.
    zhuzhyk_token: str = Field(
        min_length=16,
        validation_alias=AliasChoices("zhuzhyk_token", "ZHUZHYK_TOKEN", "SHUSHYK_TOKEN"),
    )

    # Claude. The key is read by the Anthropic SDK from ANTHROPIC_API_KEY (or an `ant auth login` profile).
    claude_model: str = "claude-sonnet-5-5"
    # Voice chat wants short, quick turns: low effort keeps latency down.
    claude_effort: str = "low"
    claude_max_tokens: int = 4096
    claude_fallbacks: bool = True

    # Internet: Claude's server-side web search (weather, exchange rates, news, fresh facts).
    web_search: bool = True
    web_search_max_uses: int = 3      # searches per turn: enough for one question, keeps voice replies quick
    local_commands: bool = True       # try deterministic Ukrainian commands before the model
    local_only: bool = False          # no model fallback or cloud speech on the backend
    # Where the home is. Empty = found automatically by IP geolocation (see below). A city name here pins the
    # home to it: it is geocoded once (Open-Meteo, keyless) and the weather, sunrise and sunset follow it.
    home_city: str = ""
    # The home's IANA timezone (Europe/Kyiv, Europe/Berlin, America/New_York...): every clock, the alarm, the
    # calendar and the TV's wall clock show this zone's time, whatever the PC's or the TV's own zone.
    timezone: str = DEFAULT_TIMEZONE

    # The weather outside the window (Open-Meteo, free, no key): shown on the TV and told to Claude.
    # The place is found automatically by IP geolocation (app/geo.py, daily, cached in place.json next to
    # weather_file). HOME_CITY, or WEATHER_LAT / WEATHER_LON set explicitly (or WEATHER_AUTO=0), pin it;
    # the defaults below (Kyiv) are only the last resort. weather_lat=0 switches the weather off.
    weather_auto: bool = True
    weather_lat: float = 50.4501
    weather_lon: float = 30.5234
    weather_city: str = "Київ"
    weather_refresh_seconds: int = 3600
    weather_file: str = "data/weather/state.json"   # last answer, so a restart shows the weather at once

    # Home Assistant (app/house.py): Жужик sees and runs the house. HA_TOKEN = a long-lived access token from the
    # HA user profile (Security tab); empty = no house. From the backend container the PC is host.docker.internal.
    ha_url: str = "http://host.docker.internal:8123"
    ha_token: str = ""
    ha_room_aliases: str = ""   # other names of vacuum rooms: "приймальня=Вітальня, зала=Вітальня"
    ha_include: str = ""   # shown although HA marks them as settings/diagnostics: patterns, e.g. "sensor.*_status"
    ha_exclude: str = ""   # entities he must neither see nor touch: comma-separated patterns, e.g. "*roborock_s5_max*"

    # The alarm clock: one alarm at a time, kept across restarts ("" = only in memory, e.g. tests).
    alarm_file: str = "data/alarm/alarm.json"
    # The songs played and skipped lately: Claude learns the taste from them ("" = only in memory).
    music_file: str = "data/music/history.json"

    # Exact time: the PC clock may drift, so the server keeps an NTP correction and the TV syncs to the server.
    # Empty = no NTP (system clock as is).
    ntp_servers: str = "pool.ntp.org,time.google.com,time.cloudflare.com"
    ntp_refresh_seconds: int = 3600

    # Voice service (speech-to-text + speaker recognition), set by docker-compose. Empty = off.
    voice_url: str = ""
    # The owner of this home: the one Жужик serves first, whose wishes are law, and whose voice print can only
    # be (re)recorded by the owner once it exists. Empty = no special owner: everyone he knows by voice is family.
    # (His creator is always Вовчик, Volodymyr Havryliuk: that is part of who he is, not a setting.)
    owner_name: str = ""
    # Other names the owner goes by, comma separated («Володимир, Вова»): an introduction by any of them counts.
    owner_aliases: str = ""
    # A voice that scores at least this against a known print, below the match threshold, is "probably them":
    # it counts as them right after a recognized turn, and can confirm who it is by name.
    voice_plausible: float = 0.35
    # What ZHUZHYK remembers about each person (JSON file; "" = only in memory, e.g. tests).
    memory_path: str = ""
    voice_continuity_seconds: float = 150.0
    # Continuity and spoken confirmations add to a print only from this score up (keeps other voices out of it).
    voice_learn_min: float = 0.40
    # An unfamiliar voice being got to know: forgotten after this long without hearing it.
    pending_ttl_seconds: float = 180.0
    # After this long apart ZHUZHYK is reminded how the last talk with the person ended.
    recall_after_seconds: float = 1800.0

    # ZHUZHYK's own voice: ElevenLabs on the PC, streamed to the TV with letter timings for the lips.
    # No key = the TV keeps its built-in Google voice. The key lives only in .env (ELEVENLABS_API_KEY).
    elevenlabs_api_key: str = ""
    tts_voice_id: str = ""                 # empty = the voice chosen at casting (tts_voice_file)
    tts_voice_file: str = ""               # JSON {"voice_id", "name"} written by `python -m app.voice_design save`
    tts_model: str = "eleven_v4_turbo"     # most emotive real-time model, speaks Ukrainian
    tts_fallback_model: str = "eleven_flash_v2_5"
    tts_sample_rate: int = 24000
    tts_stability: float = 0.5             # lower = livelier, more acted (a reply's speaking_style overrides: tts.STYLE_VOICE)
    tts_similarity: float = 0.8
    tts_style: float = 0.25
    tts_cache_dir: str = ""                # short fixed phrases (greetings, pranks) are generated once
    tts_timeout_seconds: float = 8.0
    tts_pitch: float = 1.0                # the TV raises the voice by this much (tempo and lips unchanged)
    tts_monthly_char_limit: int = 0       # 0 = no limit; over it the TV speaks with Google until next month

    # The language a new conversation starts in and he falls back to when unsure; also the TV calendar's language.
    # He always answers in the language he is spoken to. The TV's own settings pick the microphone's language.
    default_language: str = "uk"
    history_turns: int = 20          # user+assistant pairs kept per session
    session_ttl_seconds: int = 6 * 3600

    serve_frontend: bool = True
    frontend_dir: str = "../frontend"
    log_level: str = "INFO"

    # Updates: the newest release on GitHub (owner/repo). The TV app asks GET /api/update and installs a newer APK;
    # AUTO_UPDATE=false switches that off (the PC's updater service reads the same variables).
    update_repo: str = "adminpb/zhuzhyk"
    auto_update: bool = True
    update_check_minutes: int = 30

    @field_validator("timezone")
    @classmethod
    def _known_zone(cls, v: str) -> str:
        v = (v or "").strip() or DEFAULT_TIMEZONE
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            log.warning("unknown TIMEZONE %r: using %s", v, DEFAULT_TIMEZONE)
            return DEFAULT_TIMEZONE
        return v

    @field_validator("default_language")
    @classmethod
    def _language_code(cls, v: str) -> str:
        v = (v or "").strip().lower()[:2]
        return v if v.isalpha() and len(v) == 2 else "uk"

    @property
    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)


@lru_cache
def get_settings() -> Settings:
    return Settings()
