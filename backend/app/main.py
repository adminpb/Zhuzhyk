"""Жужик / Zhuzhyk AI Server: REST + WebSocket gateway between the TV and Claude."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from .ai.brain import Brain, ClaudeBrain
from .ai.persona import CREATOR, CREATOR_ALIASES, CREATOR_PREFIXES, is_creator
from .alarm import Alarm
from .config import Settings, get_settings
from .contract import (
    API_VERSION,
    AssistantReply,
    AvatarState,
    ChatRequest,
    ChatResponse,
    Command,
    Emotion,
    Envelope,
    fallback_reply,
)
from .devices import Devices
from .security import require_token, secure, token_ok
from .sessions import Session, SessionStore
from .memory import HOME, PeopleMemory
from .music import Music
from .timers import Timers
from .voice import Utterance, Voice, VoiceUnavailable, WhoSpeaks
from .tts import Speech, TtsUnavailable
from .usage import Spend, note as spend_note
from .ntp import RETRY_SECONDS as NTP_RETRY_SECONDS, Ntp
from .weather import RETRY_SECONDS as WEATHER_RETRY_SECONDS, Weather
from .page import CHECK_SECONDS as PAGE_CHECK_SECONDS
from .page import Page
from .updates import Updates, update_intent
from .ears import Ears
from .house import House
from .household import Household
from .local import LocalCommands
from .version import APP_VERSION, APP_VERSION_CODE

log = logging.getLogger("zhuzhyk")

_TOKEN_IN_URL = re.compile(r"(token=)[^&\s\"']+")
_NAME_JUNK = re.compile(r"[\[\]{}<>\"«»()\r\n\t]")


class RedactTokenFilter(logging.Filter):
    """The WebSocket carries the token in its query string; keep it out of uvicorn's logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        if "token=" in msg:
            record.msg = _TOKEN_IN_URL.sub(r"\1***", msg)
            record.args = ()
        return True


for _name in ("uvicorn.access", "uvicorn.error"):
    logging.getLogger(_name).addFilter(RedactTokenFilter())
STARTED = time.time()


# Questions about money / limits / balance: only then the costs go into his context.


class AlarmRequest(BaseModel):
    time: str = Field(min_length=1, max_length=16)
    message: str = Field(default="", max_length=400)
    who: str = Field(default="", max_length=40)


class AnnounceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    emotion: str = "neutral"
    language: str = "uk"


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    lang: str = "uk"
    speed: float = 1.0


def create_app(settings: Settings | None = None, brain: Brain | None = None,
               updates: Updates | None = None) -> FastAPI:
    settings = settings or get_settings()
    if settings.local_only:
        settings = settings.model_copy(update={
            "local_commands": True, "elevenlabs_api_key": "", "auto_update": False,
            "weather_lat": 0, "weather_auto": False, "home_city": "", "ntp_servers": "",
        })
    logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.spend = Spend(str(Path(settings.memory_path).parent / "usage.json") if settings.memory_path else "",
                                zone=settings.zone)
        app.state.ntp = Ntp(settings)  # exact time: every clock the server hands out goes through ntp.now_ms()
        app.state.weather = Weather(settings, clock=app.state.ntp.now_ms)
        app.state.geo = app.state.weather.geo   # where home is: found by IP geolocation unless pinned in config
        app.state.alarm = Alarm(settings, clock=app.state.ntp.now_ms)
        app.state.timers = Timers(
            Path(settings.alarm_file).with_name("timers.json") if settings.alarm_file else None,
            app.state.ntp.now_ms, lambda payload: broadcast(app, "timers.update", payload),
        )
        app.state.sockets = {}  # connection order breaks ties between clients with the same output priority
        app.state.primary = None
        app.state.devices = Devices(settings)
        app.state.output_lock = asyncio.Lock()
        app.state.ears = Ears()        # the PC microphone program (ears/ears.py), when it is running
        app.state.house = House(settings)   # Home Assistant: what is in the house and how to run it
        book_path = Path(settings.memory_path).with_name("household.json") if settings.memory_path else None
        app.state.household = Household(book_path, settings.zone)
        app.state.music = Music(Path(settings.music_file) if settings.music_file else None)
        app.state.local = LocalCommands(app.state.alarm, app.state.timers, app.state.house, settings.local_only)
        app.state.brain = None if settings.local_only else brain or ClaudeBrain(settings, spend=app.state.spend,
                                               weather=lambda: app.state.weather.context_line(),
                                               alarm=lambda: app.state.alarm.context_line(),
                                               clock=app.state.ntp.now_ms,
                                               home=lambda: app.state.geo.place.city if app.state.weather.enabled
                                               else "",
                                               house=app.state.house if app.state.house.enabled else None,
                                               music=app.state.music, timers=app.state.timers,
                                               household=app.state.household)
        app.state.sessions = SessionStore(settings.history_turns, settings.session_ttl_seconds, settings.default_language)
        app.state.voice = Voice(settings.voice_url, owner)
        app.state.memory = PeopleMemory(settings.memory_path)
        # what the whole home knows (the family, the dog, the house): one shared list, seen by everyone
        app.state.home_memory = PeopleMemory(Path(settings.memory_path).with_name("home.json") if settings.memory_path
                                             else None, max_facts=60)
        app.state.speech = Speech(settings)
        app.state.updates = updates or Updates(settings)   # newest GitHub release, asked lazily by the TV
        log.info("Zhuzhyk %s", APP_VERSION)
        log.info("ZHUZHYK server up, model=%s effort=%s voice=%s", settings.claude_model, settings.claude_effort,
                 settings.voice_url or "off")
        log.info("voice: %s", f"ElevenLabs {settings.tts_model}" if app.state.speech.enabled else "TV built-in TTS")
        ntp_task = asyncio.create_task(ntp_loop(app)) if app.state.ntp.enabled else None
        weather_task = asyncio.create_task(weather_loop(app)) if app.state.weather.enabled else None
        app.state.page = Page(frontend if settings.serve_frontend and frontend.is_dir() else None)
        await asyncio.to_thread(app.state.page.check)
        page_task = asyncio.create_task(page_loop(app)) if app.state.page.folder else None
        if app.state.house.enabled:
            await app.state.house.refresh(force=True)
            log.info("house: Home Assistant %s, %s entities", settings.ha_url, len(app.state.house.devices))
        watches = asyncio.create_task(watch_loop(app)) if app.state.house.enabled else None
        yield
        for task in (ntp_task, weather_task, page_task, watches):
            if task:
                task.cancel()
        await app.state.voice.close()
        await app.state.speech.close()
        await app.state.weather.close()
        await app.state.updates.close()
        await app.state.house.close()

    app = FastAPI(title="Жужик / Zhuzhyk AI Server", version=APP_VERSION, lifespan=lifespan)
    app.dependency_overrides[get_settings] = lambda: settings
    # The TV page is served from https://appassets.androidplatform.net, so it is cross-origin.
    # The bearer token, not the origin, is what protects the API.
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

    # The home's owner (OWNER_NAME, "" = none): introductions by any of the owner's names go to one voice print.
    owner = " ".join(settings.owner_name.split())
    owner = CREATOR if is_creator(owner) else owner
    owner_aliases = {a.strip().casefold() for a in [owner, *settings.owner_aliases.split(",")] if a.strip()}
    owner_prefixes: tuple[str, ...] = ()
    if owner == CREATOR:
        owner_aliases |= set(CREATOR_ALIASES)
        owner_prefixes = CREATOR_PREFIXES

    # A voice is tied to a name only after a little conversation: at least this many utterances and seconds.
    min_voice_utterances, min_voice_speech = 3, 5.0

    def plausible(u: Utterance | None, name: str | None = None, floor: float | None = None) -> bool:
        """Below the match threshold, but close enough to a known print to be that person."""
        bar = settings.voice_plausible if floor is None else floor
        return bool(u and u.best and u.score >= bar and (name is None or u.best == name))

    def clean_name(asked: str) -> str:
        """Names are data: no brackets, quotes or line breaks, and always with a capital letter."""
        n = " ".join(_NAME_JUNK.sub(" ", asked or "").split())[:40]
        return n[:1].upper() + n[1:]

    def is_owner(name: str) -> bool:
        if not owner:
            return False
        low = name.casefold()
        return low in owner_aliases or bool(owner_prefixes and low.startswith(owner_prefixes))

    def name_for_voice(asked: str, who: WhoSpeaks, u: Utterance | None, s: Session) -> str | None:
        name = clean_name(asked)
        if not name:
            return None
        target = owner if is_owner(name) else name
        if target in who.known and not plausible(u, target):
            # a voice unlike the recorded one claims that name: never mix two people in one print
            log.warning("unrecognized voice introduced itself as %s (closest %s %.2f): not recording",
                        target, u.best if u else None, u.score if u else 0.0)
            s.name_conflict = target
            return None
        return target

    def reset_pending(s: Session) -> None:
        s.pending_voice, s.pending_name, s.pending_facts, s.name_conflict = [], None, [], None

    async def confirm_known(voice: Voice, s: Session, name: str) -> str | None:
        """A voice that sounds like a known one said who it is: its close-enough utterances improve that print."""
        uids = [uid for uid, _ in s.pending_voice
                if plausible(voice.utterance(uid), name, settings.voice_learn_min)]
        n = await voice.enroll(name, uids) if uids else 0
        reset_pending(s)
        if not n:
            return None
        log.info("voice of '%s' confirmed by name: +%d utterance(s), %d samples", name, len(uids), n)
        return name

    def new_voice(voice: Voice, s: Session) -> list[tuple[str, float]]:
        """The collected utterances that are nobody we know (a far-away Вовчик is not a new person)."""
        return [(uid, d) for uid, d in s.pending_voice if not plausible(voice.utterance(uid))]

    async def enroll_if_ready(voice: Voice, s: Session) -> str | None:
        """Tie the collected utterances of an unrecognized voice to its name once there is enough of it."""
        fresh = new_voice(voice, s)
        speech = sum(d for _, d in fresh)
        if not s.pending_name or len(fresh) < min_voice_utterances or speech < min_voice_speech:
            return None
        name, uids = s.pending_name, [u for u, _ in fresh]
        n = await voice.enroll(name, uids)
        s.pending_voice, s.pending_name = [], None
        if not n:
            return None
        log.info("voice print '%s' created from %d utterances (%.1fs of speech), %d samples", name, len(uids), speech, n)
        return name

    def acquaintance(voice: Voice, s: Session, who: WhoSpeaks) -> None:
        fresh = new_voice(voice, s)
        speech = sum(d for _, d in fresh)
        who.heard = len(fresh)
        who.needed = min_voice_utterances if speech >= min_voice_speech else max(min_voice_utterances, who.heard + 1)
        who.pending_name = s.pending_name
        who.name_conflict = s.name_conflict

    tz = settings.zone   # TIMEZONE, validated in config (falls back to Europe/Kyiv)

    def clock(request_app: FastAPI) -> str:
        return datetime.fromtimestamp(request_app.state.ntp.now_ms() / 1000, tz).strftime("%H:%M")

    async def converse(request_app: FastAPI, text: str, session_id: str | None, language: str | None,
                       utterance_id: str | None = None, situation: str = ""):
        store: SessionStore = request_app.state.sessions
        s = store.get_or_create(session_id)
        async with s.lock:   # one turn at a time per conversation (HTTP and a reconnected WS can overlap)
            # Browsers and older, bundled TV pages cannot initiate a native check by voice.
            intent = update_intent(text)
            if intent:
                answer = f"На ПК у мене версія {APP_VERSION}. Версію ТВ видно в кутку екрана."
                if intent == "check":
                    answer = await request_app.state.updates.spoken_status()
                return s, AssistantReply(text=answer)
            return s, await _turn(request_app, s, text, language, utterance_id, situation)

    async def _turn(request_app: FastAPI, s: Session, text: str, language: str | None,
                    utterance_id: str | None, situation: str):
        store: SessionStore = request_app.state.sessions
        voice: Voice = request_app.state.voice
        memory: PeopleMemory = request_app.state.memory
        lang = language or s.language
        who = await voice.who(utterance_id) if voice.enabled and utterance_id else None
        if settings.local_commands:
            local = await request_app.state.local.reply(text, (who.matched_name if who else None) or "")
            if local:
                if local.command in (Command.set_alarm, Command.cancel_alarm):
                    await broadcast(request_app, "alarm.update", request_app.state.alarm.payload())
                elif who and who.matched_name:
                    local.text += request_app.state.household.take_message(who.matched_name)
                # A later model turn must not receive local commands or their results in its history.
                return local
        if settings.local_only:
            return AssistantReply(text="Я в локальному режимі. Можу сказати час, поставити таймер, "
                                       "розбудити тебе або перемкнути світло.")
        if voice.enabled and who is None:
            who = await voice.who(None)
        u = voice.utterance(utterance_id) if voice.enabled else None
        now = time.time()
        if s.pending_voice and now - s.pending_at > settings.pending_ttl_seconds:
            reset_pending(s)   # the guest went quiet long ago: the next unfamiliar voice may be someone else
        learn_follow_up = False
        if who and who.has_voice and not who.name and plausible(u, s.voice_name) \
                and now - s.voice_at < settings.voice_continuity_seconds:
            # the person who was just talking keeps talking: count it as them
            who.name, who.score = u.best, u.score
            learn_follow_up = u.speech >= 1.5 and u.score >= settings.voice_learn_min
        elif who and who.has_voice and not who.name and plausible(u):
            who.maybe = u.best
        just, s.just_enrolled = s.just_enrolled, None
        if who and just and (who.name == just or plausible(u, just)):
            who.name = who.just_enrolled = just   # the voice remembered after the last reply speaks again
        if who and who.name:
            s.voice_name, s.voice_at = who.name, now
        stranger = bool(who and who.has_voice and not who.name)
        enrolled_now = None
        if stranger:
            s.pending_voice = (s.pending_voice + [(utterance_id, u.speech if u else 0.0)])[-12:]
            s.pending_at = now
            enrolled_now = who.just_enrolled = await enroll_if_ready(voice, s)   # the name may already be known
            acquaintance(voice, s, who)
            if enrolled_now:
                s.voice_name, s.voice_at = enrolled_now, now
                stranger = False
                who.name = enrolled_now

        person = who.name if who else None
        if person:
            who.facts = memory.facts(person)
            if now - (memory.seen(person) or now) > settings.recall_after_seconds:
                who.last_seen, who.recent = memory.last_talk(person, now)
        # what he costs, every turn: the real numbers, whatever words the question uses (balance cached 5 min)
        await request_app.state.speech.refresh_account()
        note = spend_note(request_app.state.spend.claude_month(), request_app.state.speech.stats())
        situation = f"{situation} {note}".strip()
        home_facts = request_app.state.home_memory.facts(HOME)
        if home_facts:
            situation = f"{situation} Спільна пам'ять дому (це знає вся родина): {'; '.join(home_facts)}.".strip()
        reply = await request_app.state.brain.reply(list(s.history), text, lang, who, situation)
        s.language = reply.language
        request_app.state.speech.note_style(reply.text, reply.speaking_style.value)   # the voice follows the tone
        speaker = person or ((f"можливо {who.maybe}" if who.maybe else "незнайомий голос") if who and who.has_voice
                             else "голос не перевірено")
        household_turn = bool(who and who.household_turn)
        if not household_turn:
            store.append_turn(s, f"[{clock(request_app)}, {speaker}] {text}",
                              reply.model_dump_json(include={"text", "language", "emotion", "gesture", "speaking_style"}))

        if learn_follow_up and await voice.enroll(person, [utterance_id]):
            log.info("voice of '%s' learned from a follow-up (score %.2f)", person, u.score)
        if stranger:
            name = name_for_voice(reply.remember_voice, who, u, s)
            if name and name in who.known and plausible(u, name):
                s.just_enrolled = await confirm_known(voice, s, name)
            else:
                if name:
                    s.pending_name = name
                s.just_enrolled = await enroll_if_ready(voice, s)     # announced on the next turn
            enrolled_now = s.just_enrolled
            if s.just_enrolled:
                s.voice_name, s.voice_at = s.just_enrolled, time.time()

        # facts go to the person whose voice this is; a stranger's wait until that same voice gets a name
        learned = [] if household_turn else [f for f in reply.memory_updates if f and f.strip()]
        try:
            if enrolled_now:
                memory.apply(enrolled_now, s.pending_facts + learned)
                s.pending_facts = []
            elif person:
                if learned:
                    memory.apply(person, learned)
            elif stranger and learned:
                s.pending_facts = (s.pending_facts + learned)[-20:]
            home = [f for f in reply.home_memory if f and f.strip()]
            if not household_turn and home and (person or enrolled_now):
                request_app.state.home_memory.apply(HOME, home)
            if not household_turn and (person or enrolled_now):
                memory.remember_exchange(person or enrolled_now, text, reply.text)
        except Exception:  # noqa: BLE001 - memory must never cost the reply
            log.exception("memory update failed")
        await apply_alarm(request_app, reply, person or enrolled_now or "")
        if who and who.matched_name and len(reply.text) <= 1600 and reply.command == Command.none:
            reply.text += request_app.state.household.take_message(who.matched_name)
        return reply

    async def apply_alarm(request_app: FastAPI, reply, who: str) -> None:
        """set_alarm / cancel_alarm from the reply reach the alarm clock and every TV; a set without a usable
        time is downgraded to none, so the TV does nothing (the spoken text stays)."""
        alarm: Alarm = request_app.state.alarm
        try:
            if reply.command == Command.set_alarm:
                if not reply.alarm_time:
                    log.warning("set_alarm without a valid time: ignored")
                    reply.command = Command.none
                    return
                alarm.set(reply.alarm_time, reply.alarm_message, who)
            elif reply.command == Command.cancel_alarm:
                alarm.cancel()
            else:
                return
        except Exception:  # noqa: BLE001 - the alarm must never cost the reply
            log.exception("alarm update failed")
            reply.command = Command.none
            return
        await broadcast(request_app, "alarm.update", alarm.payload())

    async def select_output(request_app: FastAPI) -> None:
        """Choose one output for shared alerts. A TV takes priority over a visible browser."""
        state = request_app.state
        async with state.output_lock:
            while True:
                candidates = (ws for ws in state.sockets if state.sockets[ws] != "hidden")
                selected = min(candidates, key=lambda ws: state.sockets[ws] == "browser", default=None)
                previous = state.primary
                if previous is selected:
                    return
                state.primary = selected
                for sock in (previous, selected):
                    if sock not in state.sockets or state.sockets[sock] == "legacy":
                        continue
                    event = Envelope(type="output.primary", payload={"active": sock is selected})
                    try:
                        await asyncio.wait_for(sock.send_text(event.model_dump_json()), timeout=5)
                    except Exception:
                        state.sockets.pop(sock, None)

    async def broadcast(request_app: FastAPI, type_: str, payload: dict) -> None:
        """Sends one envelope to every open TV connection; a dead or stuck socket is simply skipped."""
        text = Envelope(type=type_, payload=payload).model_dump_json()
        for sock in list(request_app.state.sockets):
            try:
                await asyncio.wait_for(sock.send_text(text), timeout=5)
            except Exception:  # noqa: BLE001 - the socket's own handler notices the disconnect and cleans up
                request_app.state.sockets.pop(sock, None)
                await select_output(request_app)

    async def watch_loop(request_app: FastAPI) -> None:
        house = request_app.state.house
        while True:
            await asyncio.sleep(15)
            if not house.watches or request_app.state.primary is None:
                continue
            try:
                await house.refresh()
                for text in await house.check_watches():
                    await broadcast(request_app, "announce", AnnounceRequest(text=text, language=settings.default_language).model_dump())
            except Exception:
                log.exception("home status check failed")

    async def ntp_loop(request_app: FastAPI) -> None:
        """Exact time now, then every hour; after a failure again in five minutes (the last offset stays)."""
        ntp: Ntp = request_app.state.ntp
        while True:
            try:
                ok = await ntp.refresh()
            except Exception:  # noqa: BLE001 - the loop must outlive any surprise
                log.exception("ntp loop")
                ok = False
            await asyncio.sleep(settings.ntp_refresh_seconds if ok else NTP_RETRY_SECONDS)

    async def page_loop(request_app: FastAPI) -> None:
        page: Page = request_app.state.page
        while True:
            await asyncio.sleep(PAGE_CHECK_SECONDS)
            try:
                if await asyncio.to_thread(page.check):
                    log.info("a new page %s: the TVs reload it when he is quiet", page.version)
                    await broadcast(request_app, "page.version", {"page": page.version})
            except Exception:  # noqa: BLE001 - the loop must outlive any surprise
                log.exception("page loop")

    async def weather_loop(request_app: FastAPI) -> None:
        """Fresh weather now, then every hour; after a failure, again in ten minutes (old data stays meanwhile).

        The home's place is looked up first (at start, then daily): the weather is fetched right after it, so
        a move to another city shows at once."""
        weather: Weather = request_app.state.weather
        geo = weather.geo
        while True:
            if geo.due():
                try:
                    if await geo.refresh():
                        log.info("home moved to %s: fetching its weather now", geo.place.city)
                except Exception:  # noqa: BLE001 - the old place stays
                    log.exception("geo lookup")
            try:
                ok = await weather.refresh()
                if ok:
                    await broadcast(request_app, "weather.update", weather.payload())
            except Exception:  # noqa: BLE001 - the loop must outlive any surprise
                log.exception("weather loop")
                ok = False
            await asyncio.sleep(settings.weather_refresh_seconds if ok else WEATHER_RETRY_SECONDS)

    def situation_note(payload: dict) -> str:
        """What the TV knows about the moment: ZHUZHYK was asleep and this voice woke him, or it interrupted him."""
        cut = payload.get("interrupted")
        if isinstance(cut, str) and cut.strip():
            said = " ".join(cut.split()).replace("«", "").replace("»", "")[-200:]
            return (f"Тебе щойно перебили: з попередньої відповіді прозвучало лише до слів «{said}», решти не чули. "
                    "Відповідай на нове; до недоказаного вертайся, тільки якщо попросять або це справді важливо.")
        try:
            slept = float(payload.get("woke_after_min") or 0)
        except (TypeError, ValueError):
            slept = 0
        if slept > 0:
            return f"Ти дрімав {round(slept)} хв, і цей голос тебе щойно розбудив (ти ще трохи сонний, але радий)."
        return ""

    @app.get("/health")
    async def health():
        return {"status": "ok", "v": API_VERSION, "version": APP_VERSION, "uptime_s": round(time.time() - STARTED)}

    @app.get("/api/version")
    async def version():
        """Public, like /health: the running release (the page's corner label, the PC updater)."""
        return {"version": APP_VERSION, "versionCode": APP_VERSION_CODE}

    @app.get("/api/update", dependencies=[Depends(require_token)])
    async def update(request: Request, refresh: bool = False):
        """The newest release for the TV app's self-update: {version, versionCode, apk_url, sha256, notes}.
        Read status before interpreting a cached version or the offline fallback."""
        return await request.app.state.updates.latest(refresh=refresh)

    @app.post("/api/pair")
    async def pair(request: Request):
        # Parse a small plain-text body ourselves. Validation errors must never echo the invitation.
        if not secure(request):
            raise HTTPException(403, "HTTPS required")
        code = bytearray()
        async for chunk in request.stream():
            if len(code) + len(chunk) > 64:
                raise HTTPException(401, "invalid or expired invitation")
            code.extend(chunk)
        token = request.app.state.devices.redeem(code.decode("ascii", errors="replace"))
        if not token:
            raise HTTPException(401, "invalid or expired invitation")
        return JSONResponse({"token": token}, headers={"Cache-Control": "no-store"})

    @app.delete("/api/pair", dependencies=[Depends(require_token)])
    async def unpair(request: Request):
        value = request.headers["authorization"][7:]
        if not secure(request) or not request.app.state.devices.forget(value):
            raise HTTPException(403, "device token required")
        return {"ok": True}

    @app.get("/api/config", dependencies=[Depends(require_token)])
    async def config(request: Request):
        return {
            "v": API_VERSION,
            "default_language": settings.default_language,
            "timezone": settings.timezone,
            "languages": ["uk", "en", "de", "pl"],
            "states": [s.value for s in AvatarState],
            "emotions": [e.value for e in Emotion],
            "features": {"chat": True, "audio": request.app.state.voice.enabled, "memory": True, "smart_home": request.app.state.house.enabled,
                         "tts": request.app.state.speech.enabled, "local_commands": settings.local_commands,
                         "local_only": settings.local_only},
            "tts": request.app.state.speech.stats(),
        }

    @app.post("/api/chat", response_model=ChatResponse, dependencies=[Depends(require_token)])
    async def chat(body: ChatRequest, request: Request):
        s, reply = await converse(request.app, body.text.strip(), body.session_id, body.language, body.utterance_id)
        return ChatResponse(session_id=s.id, reply=reply)

    @app.get("/api/session/{session_id}", dependencies=[Depends(require_token)])
    async def session(session_id: str, request: Request):
        s = request.app.state.sessions.get(session_id)
        if s is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown session")
        return {"v": API_VERSION, "session_id": s.id, "language": s.language, "turns": len(s.history) // 2}

    @app.post("/api/stt", dependencies=[Depends(require_token)])
    async def stt(request: Request, lang: str = "", mode: str = ""):
        """The TV posts one recorded utterance (WAV, 16 kHz mono); returns text + whose voice it was.
        mode (ears.py while music plays): "glance" = only the words, "once" = nothing of it is kept."""
        wav = await request.body()
        if not wav:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "empty audio")
        if len(wav) > 2_000_000:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "audio too long")
        try:
            return await request.app.state.voice.transcribe(wav, lang or settings.default_language, mode)
        except VoiceUnavailable as e:
            log.warning("stt unavailable: %s", e)
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "voice service unavailable") from e

    @app.post("/api/announce", dependencies=[Depends(require_token)])
    async def announce(body: AnnounceRequest, request: Request):
        """Home Assistant (rest_command) asks ZHUZHYK to say something on every open TV."""
        log.info("announce: %d chars", len(body.text))
        await broadcast(request.app, "announce", body.model_dump())
        return {"ok": True, "tvs": len(request.app.state.sockets)}

    @app.post("/api/speak", dependencies=[Depends(require_token)])
    async def speak(body: SpeakRequest, request: Request):
        """ZHUZHYK's voice, streamed while it is generated (frame format in app/tts.py). 503 = use the TV's own voice."""
        try:
            frames = await request.app.state.speech.speak(body.text, body.lang, body.speed)
        except TtsUnavailable as e:
            log.info("speak: TV voice instead (%s)", e)
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "tts unavailable") from e
        frames = request.app.state.ears.copy_voice(frames)   # to know his own voice when somebody interrupts him
        return StreamingResponse(frames, media_type="application/x-zhuzhyk-speech",
                                 headers={"X-Zhuzhyk-Pitch": f"{request.app.state.speech.pitch:.3f}"})

    @app.get("/api/usage", dependencies=[Depends(require_token)])
    async def usage(request: Request):
        await request.app.state.speech.refresh_account()
        return {"claude": request.app.state.spend.claude_month(), "voice": request.app.state.speech.stats()}

    @app.get("/api/weather", dependencies=[Depends(require_token)])
    async def weather(request: Request):
        snap = request.app.state.weather.payload()
        if snap is None:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "no weather")
        return snap

    @app.get("/api/alarm", dependencies=[Depends(require_token)])
    async def alarm_get(request: Request):
        return request.app.state.alarm.payload()

    @app.post("/api/alarm", dependencies=[Depends(require_token)])
    async def alarm_set(body: AlarmRequest, request: Request):
        try:
            request.app.state.alarm.set(body.time, body.message, body.who)
        except ValueError as e:
            raise HTTPException(422, "time must be HH:MM (24-hour)") from e
        payload = request.app.state.alarm.payload()
        await broadcast(request.app, "alarm.update", payload)
        return payload

    @app.delete("/api/alarm", dependencies=[Depends(require_token)])
    async def alarm_delete(request: Request):
        request.app.state.alarm.cancel()
        payload = request.app.state.alarm.payload()
        await broadcast(request.app, "alarm.update", payload)
        return payload

    @app.get("/api/time", dependencies=[Depends(require_token)])
    async def server_time(request: Request):
        ntp: Ntp = request.app.state.ntp
        return {"server_time": ntp.now_ms(), "ntp": ntp.status()}

    @app.get("/api/voices", dependencies=[Depends(require_token)])
    async def voices(request: Request):
        return {"voices": await request.app.state.voice.known_voices(fresh=True)}

    @app.websocket("/ws")
    async def ws(websocket: WebSocket):
        kind = websocket.query_params.get("client")
        device_token = None
        role = None
        if websocket.query_params.get("auth") == "device":
            await websocket.accept()
            try:
                if secure(websocket):
                    frame = await asyncio.wait_for(websocket.receive(), timeout=5)
                    if frame["type"] == "websocket.disconnect":
                        return
                    device_token = frame.get("text") or ""
                    role = websocket.app.state.devices.role(device_token)
            except asyncio.TimeoutError:
                pass
            if not ((role == "tv" and kind == "tv") or (role == "browser" and kind in ("browser", "hidden"))):
                await websocket.close(code=4401, reason="invalid device")
                return
        elif not token_ok(websocket.query_params.get("token"), settings):
            await websocket.close(code=4401, reason="invalid token")
            return
        else:
            await websocket.accept()
        store: SessionStore = websocket.app.state.sessions
        s = store.get_or_create(websocket.query_params.get("session_id"))

        async def send(type_: str, payload: dict | None = None, id_: str | None = None):
            await websocket.send_text(Envelope(type=type_, id=id_, payload=payload or {}).model_dump_json())

        # tz / default_language: the TV shows the home's time zone and the calendar in the home's language
        state = websocket.app.state
        tv_first = kind == "tv" and not any(k in ("legacy", "tv") for k in state.sockets.values())
        timers = state.timers.payload()
        await send("session.ready", {"session_id": s.id, "language": s.language, "tz": settings.timezone,
                                     "default_language": settings.default_language,
                                     "primary": kind is None or tv_first,
                                     "page": websocket.app.state.page.version,
                                     "timers": timers})
        snap = websocket.app.state.weather.payload()
        if snap:
            await send("weather.update", snap)   # the TV paints the sky right away, not in up to an hour
        alarm_snapshot = state.alarm.payload()
        await send("alarm.update", alarm_snapshot)
        ears: Ears = websocket.app.state.ears
        if ears.connected:   # a PC microphone listens instead of the TV's own (none is the page's default)
            await send("mic.status", ears.status())
        music: Music = websocket.app.state.music
        music.ears = lambda on: ears.music(music.owner, on)
        websocket.app.state.sockets[websocket] = kind if kind in ("tv", "browser", "hidden") else "legacy"
        busy = asyncio.Lock()
        try:
            # A change made during the greeting preceded registration for broadcasts.
            if timers["items"] != state.timers.payload()["items"]:
                await send("timers.update", state.timers.payload())
            if alarm_snapshot["at"] != state.alarm.payload()["at"]:
                await send("alarm.update", state.alarm.payload())
            await select_output(websocket.app)
            if tv_first and state.primary is not websocket:
                await send("output.primary", {"active": False})
            while True:
                if device_token:
                    try:
                        raw = await asyncio.wait_for(websocket.receive_text(), timeout=2)
                    except asyncio.TimeoutError:
                        raw = None
                    if state.devices.role(device_token) != role:
                        await websocket.close(code=4401, reason="device expired or revoked")
                        return
                    if raw is None:
                        continue
                else:
                    raw = await websocket.receive_text()
                try:
                    msg = Envelope.model_validate_json(raw)
                except ValidationError:
                    await send("error", {"code": "bad_message", "message": "expected a v1 envelope"})
                    continue

                if msg.type == "ping":
                    await send("pong", id_=msg.id)
                elif msg.type == "client.visibility" and kind in ("browser", "hidden"):
                    if websocket in websocket.app.state.sockets:
                        websocket.app.state.sockets[websocket] = "hidden" if msg.payload.get("hidden") else "browser"
                        await select_output(websocket.app)
                elif msg.type == "time.ping":
                    # the TV measures the round trip itself and sets its clock to server_time + rtt / 2
                    await send("time.pong", {"t0": msg.payload.get("t0"), "server_time": websocket.app.state.ntp.now_ms()},
                               msg.id)
                elif msg.type == "timers.done":
                    await websocket.app.state.timers.done(msg.payload.get("ids"))
                elif msg.type == "alarm.snooze":
                    alarm = websocket.app.state.alarm
                    if alarm.snooze(msg.payload.get("at"), msg.payload.get("minutes")):
                        await broadcast(websocket.app, "alarm.update", alarm.payload())
                    else:
                        await send("alarm.update", alarm.payload(), msg.id)
                elif msg.type == "alarm.done":
                    alarm: Alarm = websocket.app.state.alarm
                    if alarm.done(msg.payload.get("at")):
                        await broadcast(websocket.app, "alarm.update", alarm.payload())
                    else:
                        await send("alarm.update", alarm.payload(), msg.id)   # another alarm by now: resync
                elif msg.type == "user.text":
                    text = str(msg.payload.get("text", "")).strip()[:4000]
                    if not text:
                        await send("error", {"code": "empty_text"}, msg.id)
                        continue
                    if busy.locked():
                        await send("error", {"code": "busy", "message": "still answering the previous turn"}, msg.id)
                        continue
                    async with busy:
                        await send("avatar.state", {"state": "thinking", "emotion": "curious"}, msg.id)
                        try:
                            s, reply = await converse(websocket.app, text, s.id, msg.payload.get("language"),
                                                      msg.payload.get("utterance_id"),
                                                      situation_note(msg.payload))
                        except Exception:  # noqa: BLE001 - one bad turn must not drop the connection
                            log.exception("turn failed")
                            reply = fallback_reply(s.language)
                        await send("assistant.response", reply.model_dump(mode="json"), msg.id)
                elif role == "browser" and msg.type.startswith(("mic.", "music.")):
                    await send("error", {"code": "forbidden"}, msg.id)
                elif msg.type == "music.cmd":
                    await music.command(websocket, send, str(msg.payload.get("name") or ""))
                elif msg.type == "music.state":
                    await music.active(websocket, bool(msg.payload.get("active")))
                elif await ears.from_page(websocket, msg.type, msg.payload):
                    pass
                else:
                    await send("error", {"code": "unknown_type", "message": msg.type}, msg.id)
        except WebSocketDisconnect:
            pass
        finally:
            websocket.app.state.sockets.pop(websocket, None)
            await select_output(websocket.app)
            await music.page_gone(websocket)
            await ears.page_gone(websocket)

    @app.websocket("/ws/ears")
    async def ws_ears(websocket: WebSocket):
        """The PC microphone program (ears/ears.py): one connection at a time, a new one replaces the old."""
        if not token_ok(websocket.query_params.get("token"), settings):
            await websocket.close(code=4401, reason="invalid token")
            return
        await websocket.accept()
        ears: Ears = websocket.app.state.ears
        old = await ears.attach(websocket)
        if old is not None:
            try:
                await old.close(code=4000, reason="replaced")
            except Exception:  # noqa: BLE001 - already gone
                pass
        await broadcast(websocket.app, "mic.status", ears.status())
        try:
            while True:
                try:
                    msg = Envelope.model_validate_json(await websocket.receive_text())
                except ValidationError:
                    continue
                if msg.type == "mic.event":
                    await ears.from_ears(msg.payload)
        except WebSocketDisconnect:
            pass
        finally:
            if await ears.detach(websocket):
                await broadcast(websocket.app, "mic.status", ears.status())

    frontend = Path(settings.frontend_dir)
    if not frontend.is_absolute():
        frontend = (Path(__file__).resolve().parent.parent / frontend).resolve()
    if settings.serve_frontend and frontend.is_dir():
        # Browser frontend: pair at / using the token form.
        app.mount("/", FreshStaticFiles(directory=frontend, html=True), name="frontend")

    return app
class FreshStaticFiles(StaticFiles):
    """The page is edited live: make the TV's WebView ask every time (a 304 when nothing changed),
    instead of keeping a guessed-fresh copy of a module for hours."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


# Run with: uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000
