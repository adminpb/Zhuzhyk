"""What SHUSHYK costs: Claude tokens counted from every reply, the ElevenLabs balance read from the account.

Claude: the regular API key cannot read the organization's bill, so every response's usage is added up here
(per calendar month) and priced with the list prices below. ElevenLabs: the subscription endpoint gives the
real balance (cached for a few minutes).
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime
from pathlib import Path
from typing import Any

log = logging.getLogger("shushyk.usage")

# $ per million tokens: input, output, cache read. Cache writes (5 min) cost 1.25x input.
PRICES = {
    "claude-opus-5-5": (4.0, 20.0, 0.20),
    "claude-opus-5": (5.0, 25.0, 0.50),
    "claude-opus-4-8": (5.0, 25.0, 0.50),
    "claude-fable-5-2": (8.0, 40.0, 0.20),
    "claude-sonnet-5-5": (2.0, 10.0, 0.10),
    "claude-sonnet-5": (2.0, 10.0, 0.20),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
}
SEARCH_USD = 0.01          # web search: $10 per 1000


def _price(model: str) -> tuple[float, float, float]:
    for k, v in PRICES.items():
        if model.startswith(k):
            return v
    return PRICES["claude-opus-5-5"]


class Spend:
    def __init__(self, path: str = "", zone: Any = None):
        self.zone = zone                 # the home time zone: "today" is the home's day
        self.path = Path(path) if path else None
        self.data: dict[str, Any] = {}
        if self.path:
            try:
                self.data = json.loads(self.path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self.data = {}
        self.data.setdefault("since", time.strftime("%d.%m.%Y"))   # counting started here: earlier costs are unknown

    def month(self) -> str:
        return datetime.now(self.zone).strftime("%Y-%m")

    def day(self) -> str:
        return datetime.now(self.zone).strftime("%Y-%m-%d")

    def claude(self, model: str, usage: Any) -> None:
        """Adds one Claude response (every response of a turn, resumed searches included)."""
        g = lambda name: getattr(usage, name, 0) or 0  # noqa: E731
        inp, out, cr, cw = g("input_tokens"), g("output_tokens"), g("cache_read_input_tokens"), g("cache_creation_input_tokens")
        searches = getattr(getattr(usage, "server_tool_use", None), "web_search_requests", 0) or 0
        pi, po, pc = _price(model or "")
        usd = (inp * pi + out * po + cr * pc + cw * pi * 1.25) / 1e6 + searches * SEARCH_USD
        m = self.data.setdefault(self.month(), {}).setdefault("claude", {})
        for k, v in (("calls", 1), ("input", inp), ("output", out), ("cache_read", cr), ("cache_write", cw),
                     ("searches", searches)):
            m[k] = m.get(k, 0) + v
        m["usd"] = round(m.get("usd", 0.0) + usd, 4)
        days = m.setdefault("days", {})
        days[self.day()] = round(days.get(self.day(), 0.0) + usd, 4)
        self._save()

    def claude_month(self) -> dict:
        m = self.data.get(self.month(), {}).get("claude", {})
        days = m.get("days", {})
        return {**m, "since": self.data.get("since", ""), "today": days.get(self.day(), 0.0), "days_counted": len(days)}

    def _save(self) -> None:
        if not self.path:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.path)
        except OSError as e:
            log.warning("usage not saved: %s", e)


def note(claude: dict, voice: dict) -> str:
    """One line for SHUSHYK's context in every turn: what he costs (Anthropic, ElevenLabs, together)."""
    since = claude.get("since", "")
    counted = f"; сервер рахує лише з {since}, раніших витрат не видно" if since else ""
    usd = claude.get("usd", 0.0)
    days = claude.get("days_counted", 0)
    if claude.get("calls"):
        a = (f"Anthropic (Claude, твій розум): цього місяця ≈${usd:.2f} за {claude.get('calls', 0)} звернень, "
             f"{claude.get('searches', 0)} пошуків в інтернеті, за цінами Anthropic")
        if days:
            a += f"; сьогодні ≈${claude.get('today', 0):.2f}, у середньому ≈${usd / days:.2f} на день"
        a += counted
    else:
        a = f"Anthropic (Claude): цього місяця поки нічого не пораховано{counted}"
    acc = voice.get("account") or {}
    price = acc.get("price_usd") or 0.0
    if acc.get("character_limit"):
        used, limit = acc.get("character_count", 0), acc.get("character_limit", 0)
        reset = acc.get("next_character_count_reset_unix")
        when = f", оновиться й наступний платіж {datetime.fromtimestamp(reset):%d.%m}" if reset else ""
        e = (f"ElevenLabs (твій голос): тариф {acc.get('tier')}" + (f", ${price:.2f} на місяць (≈${price / 30:.2f} на день)"
             if price else "") + f"; використано {used} з {limit} кредитів ({used * 100 // max(1, limit)}%), "
             f"лишилось {max(0, limit - used)}{when}; одна літера коштує 0,5 кредиту")
    elif voice.get("enabled"):
        e = f"ElevenLabs (твій голос): цього місяця надіслано {voice.get('chars_this_month', 0)} літер"
    else:
        e = "ElevenLabs: власного голосу ще немає, говориш вбудованим голосом телевізора (безкоштовно)"
    if voice.get("paused"):
        e += f"; зараз призупинено ({voice['paused'][:80]})"
    total = f"Разом цього місяця ≈${usd + price:.2f}"
    if days:
        total += f", у середньому ≈${usd / days + price / 30:.2f} на день"
    return ("Витрати (твої власні, знай їх; називай, коли питають про гроші, долари, кредити чи скільки ти "
            f"з'їв чи потратив). {a}. {e}. {total}.")
