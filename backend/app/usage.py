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
    def __init__(self, path: str = ""):
        self.path = Path(path) if path else None
        self.data: dict[str, Any] = {}
        if self.path:
            try:
                self.data = json.loads(self.path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self.data = {}
        self.data.setdefault("since", time.strftime("%d.%m.%Y"))   # counting started here: earlier costs are unknown

    @staticmethod
    def month() -> str:
        return time.strftime("%Y-%m")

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
        self._save()

    def claude_month(self) -> dict:
        return {**self.data.get(self.month(), {}).get("claude", {}), "since": self.data.get("since", "")}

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
    """One line for SHUSHYK's context, when he is asked about costs."""
    parts = []
    since = claude.get("since", "")
    counted = f" (сервер рахує лише з {since}, раніші витрати йому не видно)" if since else ""
    if claude.get("calls"):
        parts.append(f"Claude (твій розум) цього місяця: ≈${claude.get('usd', 0):.2f} за {claude.get('calls', 0)} "
                     f"звернень, {claude.get('searches', 0)} пошуків в інтернеті, за цінами Anthropic{counted}")
    else:
        parts.append(f"Claude цього місяця: поки нічого не пораховано{counted}")
    acc = voice.get("account") or {}
    if acc.get("character_limit"):
        used, limit = acc.get("character_count", 0), acc.get("character_limit", 0)
        reset = acc.get("next_character_count_reset_unix")
        when = f", оновиться {datetime.fromtimestamp(reset):%d.%m}" if reset else ""
        parts.append(f"голос ElevenLabs (тариф {acc.get('tier')}): використано {used} з {limit} кредитів, "
                     f"лишилось {max(0, limit - used)}{when}; одна літера коштує 0,5 кредиту")
    elif voice.get("enabled"):
        parts.append(f"голос ElevenLabs: цього місяця надіслано {voice.get('chars_this_month', 0)} літер")
    else:
        parts.append("власного голосу ще немає: говориш вбудованим голосом телевізора (безкоштовно)")
    if voice.get("paused"):
        parts.append(f"голос ElevenLabs зараз призупинено ({voice['paused'][:80]})")
    return "Витрати: " + "; ".join(parts) + "."
