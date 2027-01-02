"""ZHUZHYK's brain: one Claude call per user turn, returning a validated AssistantReply."""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime
from typing import Any, Callable, Protocol

import anthropic
from pydantic import ValidationError

from .. import season
from .. import house as house_mod
from .. import music as music_mod
from .. import timers as timer_mod
from .. import household as household_mod
from ..config import Settings
from ..contract import AssistantReply, AvatarState, Emotion, fallback_reply, reply_json_schema
from ..voice import WhoSpeaks
from .persona import build_system_prompt

log = logging.getLogger("zhuzhyk.brain")

FALLBACK_BETA = "server-side-fallback-2026-07-01"
# A long web search can pause the server-side loop; resume it at most this many times.
MAX_PAUSE_RESUMES = 3
MAX_TOOL_ROUNDS = 5        # house tool calls in one turn (look, act, check)

# Web search on demand: the server tool's definition is ~6k tokens in every request, so the turn only carries
# this small client tool; when it is called, a separate request with the real web search finds the answer.
SEARCH_TOOL = {
    "name": "web_search",
    "description": "Search the internet for anything current or that changes (news, prices, schedules, events, "
                   "sports results, opening hours) or a fact you are not sure about. Give one precise query, with "
                   "the city and date when they matter. Returns a short summary of what was found.",
    "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
}
SEARCH_SYSTEM = ("Ти шукаєш в інтернеті для домашнього помічника. Знайди відповідь на запит і дай стислий "
                 "фактичний підсумок українською: 2–5 речень із конкретними цифрами, датами, назвами. "
                 "Нічого не вигадуй; якщо не знайшов, так і скажи.")

_WEEKDAYS_UK = ["понеділок", "вівторок", "середа", "четвер", "пʼятниця", "субота", "неділя"]


class Brain(Protocol):
    async def reply(
        self, history: list[dict[str, Any]], user_text: str, language: str, who: WhoSpeaks | None = None,
        situation: str = "",
    ) -> AssistantReply: ...


class ClaudeBrain:
    def __init__(self, settings: Settings, client: anthropic.AsyncAnthropic | None = None, spend: Any = None,
                 weather: Callable[[], str] | None = None, alarm: Callable[[], str] | None = None,
                 clock: Callable[[], int] | None = None, home: Callable[[], str] | None = None,
                 house: Any = None, music: Any = None, timers: timer_mod.Timers | None = None,
                 household: household_mod.Household | None = None) -> None:
        self._s = settings
        self._spend = spend          # adds up what every response costs (app/usage.py)
        self._weather = weather      # one line about the real weather at home (app/weather.py), "" if unknown
        self._alarm = alarm          # «Будильник: стоїть на 07:00 (завтра).» (app/alarm.py), "" when none is set
        self._home = home            # the detected home city (app/geo.py), "" if unknown
        self._house = house          # Home Assistant (app/house.py): tools and the «Дім» list, or None
        self._music = music          # app/music.py: finds songs and keeps the queue
        self._timers = timers
        self._household = household
        self._clock = clock or (lambda: int(time.time() * 1000))   # NTP-corrected epoch ms (app/ntp.py)
        # Credentials come from ANTHROPIC_API_KEY or an `ant auth login` profile; never from the TV.
        # A voice turn cannot wait minutes: one retry, then ZHUZHYK says he lost his thought.
        self._client = client or anthropic.AsyncAnthropic(timeout=90.0, max_retries=1)
        self._schema = reply_json_schema()
        self._system = build_system_prompt(settings.owner_name, settings.default_language, settings.owner_aliases)

    def _tools(self) -> list[dict[str, Any]]:
        tools: list[dict[str, Any]] = []
        if self._s.web_search:
            tools.append(SEARCH_TOOL)
        if self._house is not None and self._house.devices:
            tools.extend(house_mod.TOOLS)
        if self._music is not None:
            tools.append(music_mod.TOOL)
        if self._timers is not None:
            tools.append(timer_mod.TOOL)
        if self._household is not None:
            tools.append(household_mod.TOOL)
        return tools

    def _system_blocks(self) -> list[dict[str, Any]]:
        blocks = [{"type": "text", "text": self._system, "cache_control": {"type": "ephemeral"}}]
        catalog = self._house.catalog() if self._house is not None else ""
        if catalog:   # changes rarely (re-read every ten minutes): cached as its own block after the persona
            blocks.append({"type": "text", "text": catalog, "cache_control": {"type": "ephemeral"}})
        return blocks

    def _now_note(self, who: WhoSpeaks | None = None, situation: str = "") -> str:
        """Date, time and home city: sent with every turn (after the cached prefix) so the model knows 'today'."""
        now = datetime.fromtimestamp(self._clock() / 1000, self._s.zone)
        weather = self._line(self._weather, "weather")
        music = self._line(self._music.note, "music") if self._music is not None else ""
        alarm = self._line(self._alarm, "alarm")
        city = (self._s.home_city or self._line(self._home, "home")
                or (self._s.weather_city if weather else "невідоме (перепитай, якщо треба для погоди)"))
        return (
            f"[Контекст, не від користувача: зараз {_WEEKDAYS_UK[now.weekday()]}, "
            f"{now:%d.%m.%Y}, {now:%H:%M} ({self._s.timezone}). Місто дому: {city}."
            + (f" {weather}" if weather else "")
            + (f" {alarm}" if alarm else "")
            + (f" {music}" if music else "")
            + (f" {season.note(now.date())}" if season.festive(now.date()) else "")
            + (f" {who.note()}" if who else "")
            + (f" {situation}" if situation else "")
            + "]"
        )

    @staticmethod
    def _line(source: Callable[[], str] | None, what: str) -> str:
        if source is None:
            return ""
        try:
            return source()
        except Exception as e:  # noqa: BLE001 - a context line must never cost a reply
            log.warning("%s line failed: %s", what, e)
            return ""

    async def _create(self, params: dict[str, Any]) -> Any:
        if self._s.claude_fallbacks:
            # On a safety decline the API re-runs the turn on a fallback model inside the same call.
            response = await self._client.beta.messages.create(**params, betas=[FALLBACK_BETA], fallbacks="default")
        else:
            response = await self._client.messages.create(**params)
        if self._spend is not None:
            try:
                self._spend.claude(getattr(response, "model", "") or self._s.claude_model, response.usage)
            except Exception as e:  # counting must never break a reply
                log.warning("usage not counted: %s", e)
        return response

    async def _search(self, query: str) -> str:
        """One web search, asked as its own small request so the turn never carries the search tool."""
        query = " ".join(str(query).split())[:300]
        if len(query) < 3:   # a stray call ("x") must not cost a search: answer from what is already found
            return "query too short: no search made; answer with what you already have"
        now = datetime.fromtimestamp(self._clock() / 1000, self._s.zone)
        city = self._s.home_city or self._line(self._home, "home") or self._s.weather_city
        params: dict[str, Any] = dict(
            model=self._s.claude_model, max_tokens=1024, system=SEARCH_SYSTEM,
            # No user_location: the search API rejects country "UA"; the city and date go into the question.
            tools=[{"type": "web_search_20260318", "name": "web_search", "max_uses": self._s.web_search_max_uses}],
            messages=[{"role": "user", "content": f"Сьогодні {now:%d.%m.%Y}, місто дому: {city}. Запит: {query}"}],
        )
        response = await self._create(params)
        for _ in range(MAX_PAUSE_RESUMES):
            if response.stop_reason != "pause_turn":
                break
            params["messages"] = [*params["messages"], {"role": "assistant", "content": response.content}]
            response = await self._create(params)
        text = " ".join(b.text for b in response.content if getattr(b, "type", None) == "text").strip()
        log.info("web search %r -> %d chars", query[:80], len(text))
        return text or "nothing found"

    async def _run_tool(self, name: str, args: dict[str, Any], who: WhoSpeaks | None = None) -> str:
        if name == "household" and self._household is not None:
            return self._household.run(args, who)
        if name == "web_search":
            try:
                return await self._search(args.get("query", ""))
            except anthropic.APIError as e:
                log.warning("web search failed: %s", e)
                return "web search is unavailable right now"
        if name == "find_music" and self._music is not None:
            return await self._music.find(args.get("songs") or [])
        if name == "manage_timers" and self._timers is not None:
            return await self._timers.run(args)
        if self._house is not None:
            return await self._house.run(name, args)
        return f"unknown tool {name}"

    async def reply(
        self, history: list[dict[str, Any]], user_text: str, language: str, who: WhoSpeaks | None = None,
        situation: str = "",
    ) -> AssistantReply:
        if self._house is not None:
            await self._house.refresh()
        user_content = [{"type": "text", "text": self._now_note(who, situation)}, {"type": "text", "text": user_text}]
        history = list(history)
        if history and isinstance(history[-1].get("content"), str):
            # cache the conversation so far: the next turn re-reads it instead of paying for it again
            last = history[-1]
            history[-1] = {"role": last["role"],
                           "content": [{"type": "text", "text": last["content"], "cache_control": {"type": "ephemeral"}}]}
        messages: list[dict[str, Any]] = [*history, {"role": "user", "content": user_content}]
        params: dict[str, Any] = dict(
            model=self._s.claude_model,
            max_tokens=self._s.claude_max_tokens,
            system=self._system_blocks(),
            messages=messages,
            output_config={
                "effort": self._s.claude_effort,
                "format": {"type": "json_schema", "schema": self._schema},
            },
        )
        tools = self._tools()
        if tools:
            params["tools"] = tools
        container: str | None = None
        try:
            response = await self._create(params)
            pauses = rounds = 0
            while True:
                if response.stop_reason == "pause_turn" and pauses < MAX_PAUSE_RESUMES:
                    # A long server-side search loop pauses; send the paused turn back unchanged to resume it.
                    pauses += 1
                    container = getattr(getattr(response, "container", None), "id", None) or container
                    messages.append({"role": "assistant", "content": response.content})
                    if container:
                        params["container"] = container
                elif response.stop_reason == "tool_use" and rounds < MAX_TOOL_ROUNDS:
                    # client tools run here (the house, web search on demand), results go back in the same turn
                    rounds += 1
                    messages.append({"role": "assistant", "content": response.content})
                    results = []
                    for b in response.content:
                        if getattr(b, "type", None) == "tool_use":
                            out = await self._run_tool(b.name, dict(b.input or {}), who)
                            log.info("tool %s completed", b.name)
                            results.append({"type": "tool_result", "tool_use_id": b.id, "content": out})
                    messages.append({"role": "user", "content": results})
                else:
                    break
                response = await self._create(params)
        except anthropic.AuthenticationError:
            log.error("Claude rejected the credentials: set ANTHROPIC_API_KEY in .env")
            return _error_reply(language)
        except anthropic.RateLimitError:
            log.warning("Claude rate limit hit after retries")
            return _error_reply(language)
        except anthropic.APIStatusError as e:
            log.error("Claude API error %s: %s (request %s)", e.status_code, e.message, e.request_id)
            return _error_reply(language)
        except anthropic.APIConnectionError as e:
            log.error("Cannot reach Claude API: %s", e)
            return _error_reply(language)

        searches = getattr(getattr(response.usage, "server_tool_use", None), "web_search_requests", 0) or 0
        log.info(
            "claude model=%s stop=%s in=%s out=%s cache_read=%s cache_write=%s searches=%s",
            response.model,
            response.stop_reason,
            response.usage.input_tokens,
            response.usage.output_tokens,
            getattr(response.usage, "cache_read_input_tokens", None),
            getattr(response.usage, "cache_creation_input_tokens", None),
            searches,
        )
        if response.stop_reason == "refusal":
            return fallback_reply(language)
        if response.stop_reason == "max_tokens":
            log.warning("reply truncated at max_tokens=%s", self._s.claude_max_tokens)
        if response.stop_reason == "pause_turn":
            log.warning("web search still paused after %s resumes", MAX_PAUSE_RESUMES)
            return _error_reply(language)
        return parse_reply(response.content, language)


def parse_reply(content: list[Any], language: str) -> AssistantReply:
    # With web search the content also holds search blocks; the structured answer is the last text block.
    text = next((b.text for b in reversed(content) if getattr(b, "type", None) == "text"), None)
    if not text:
        return fallback_reply(language)
    try:
        data = json.loads(text)
        data["avatar_state"] = AvatarState.speaking.value
        if isinstance(data.get("text"), str) and len(data["text"]) > 2000:   # too long to speak: keep the start
            cut = data["text"][:2000]
            data["text"] = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? ")) + 1] or cut
        return AssistantReply.model_validate(data)
    except (json.JSONDecodeError, ValidationError, TypeError) as e:
        log.warning("invalid reply from model (%s): %.200s", e, text)
        return fallback_reply(language)


def _error_reply(language: str) -> AssistantReply:
    r = fallback_reply(language)
    r.emotion = Emotion.concerned
    return r
