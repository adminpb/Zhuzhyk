"""Home Assistant: Жужик looks at and runs the house through it.

He sees every entity HA has, with its room, and works out how to run it from its domain. Claude gets two tools (TOOLS): home_status reads states, home_control calls
a service of the entity's own domain. Opening a lock, a garage door or a gate and disarming an alarm need
confirmed=true, which the persona allows only after the person said yes to that very action.

Configured with HA_URL and HA_TOKEN (a long-lived access token from the HA user profile) in .env.
"""

from __future__ import annotations

import asyncio
import difflib
import fnmatch
import json
import logging
import re
import time
from typing import Any

import httpx
import websockets

from . import wled
from .config import Settings

log = logging.getLogger("zhuzhyk.house")

CATALOG_TTL = 600          # s: the list of entities is re-read every ten minutes
# Not for him: HA's own plumbing. With the entities HA marks as settings or diagnostics (Zigbee link quality,
# last seen, identify buttons, child locks…) and hidden ones, these stay out of his list: fewer tokens, less noise.
SKIP_DOMAINS = {"update", "tts", "stt", "notify", "zone", "sun", "image", "conversation", "event", "wake_word",
                "assist_satellite", "ai_task", "tag"}
SKIP_CATEGORIES = {"config", "diagnostic"}
READ_ONLY = {"sensor", "binary_sensor", "weather", "sun", "person", "device_tracker", "zone", "event"}
# actions that open the house or switch its guard off: only after an explicit yes
RISKY_SERVICES = {"unlock", "open", "open_cover", "open_valve", "alarm_disarm", "set_cover_position"}
RISKY_DOMAINS = {"lock", "alarm_control_panel"}
RISKY_COVERS = {"garage", "gate", "door"}
KEEP_ATTRS = ("brightness", "color_temp_kelvin", "current_temperature", "temperature", "target_temp_low",
              "target_temp_high", "hvac_action", "current_position", "percentage", "volume_level", "media_title",
              "unit_of_measurement", "device_class", "battery_level", "options", "effect")
BACK_TTL = 12 * 3600       # s: how long «поверни як було» remembers the light before his first mode

TOOLS = [
    {
        "name": "home_status",
        "description": "Read the current state of devices in the house (Home Assistant): only the ones the question "
                       "is about, by their entity ids from the «Дім» list (at most 10). For a read-only "
                       "departure check use ['departure']. To announce a future state transition once, pass "
                       "one sensor entity id, notify_when (exact raw target state) and a short announcement. "
                       "Watches last up to 24 hours or until server restart.",
        "input_schema": {"type": "object", "properties": {
            "entity_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 10},
            "notify_when": {"type": "string"}, "announcement": {"type": "string"}},
            "required": ["entity_ids"]},
    },
    {
        "name": "home_control",
        "description": "Run a Home Assistant service on one device from the «Дім» list: the service belongs to the "
                       "entity's own domain (light.turn_on, climate.set_temperature, cover.close_cover, "
                       "media_player.volume_set, scene.turn_on…). data: the service fields, e.g. "
                       "{\"brightness_pct\": 40}, {\"temperature\": 22}, {\"color_name\": \"warmwhite\"}. "
                       "confirmed: true only when the person explicitly said yes to opening a lock, garage door "
                       "or gate, or disarming the alarm. A robot vacuum with rooms in the «Дім» list cleans chosen "
                       "rooms with service clean_rooms, data {\"rooms\": [\"Кухня\", ...], \"repeat\": 1-3 passes}.",
        "input_schema": {"type": "object", "properties": {
            "entity_id": {"type": "string"},
            "service": {"type": "string"},
            "data": {"type": "object"},
            "confirmed": {"type": "boolean"}}, "required": ["entity_id", "service"]},
    },
]


class House:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self.url = settings.ha_url.rstrip("/")
        self.token = settings.ha_token
        self.exclude = [p.strip() for p in settings.ha_exclude.split(",") if p.strip()]
        self.include = [p.strip() for p in settings.ha_include.split(",") if p.strip()]
        self.aliases = {k.strip().lower(): v.strip() for k, _, v in
                        (a.partition("=") for a in settings.ha_room_aliases.split(",")) if k.strip() and v.strip()}
        self.rooms: dict[str, dict[str, int]] = {}   # vacuum entity_id -> room name -> segment id (Roborock map)
        self.modes: dict[str, dict[str, Any]] = {}   # WLED light -> its effects, and the entities of palette, speed, intensity
        self.before: dict[str, dict[str, Any]] = {}  # WLED light -> how it was before his first mode
        self.client = client or httpx.AsyncClient(timeout=10.0)
        self.devices: dict[str, dict[str, Any]] = {}   # entity_id -> {name, area, domain, device_class}
        self.read_at = 0.0
        self.error = ""
        self.watches: dict[str, tuple[str, str, float]] = {}

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.token)

    async def close(self) -> None:
        await self.client.aclose()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    # ---------------------------------------------------------------- the list of devices he may touch
    async def refresh(self, force: bool = False) -> None:
        if not self.enabled or (not force and time.monotonic() - self.read_at < CATALOG_TTL):
            return
        try:
            entities, devices, areas = await self._ws(
                "config/entity_registry/list", "config/device_registry/list", "config/area_registry/list")
            states = {s["entity_id"]: s for s in (await self._get("/api/states"))}
        except Exception as e:  # noqa: BLE001 - HA down or the token revoked: he just cannot see the house
            self.error = str(e)[:200]
            log.warning("home assistant unreachable: %s", self.error)
            self.read_at = time.monotonic() - CATALOG_TTL + 60   # try again in a minute
            return
        area_name = {a["area_id"]: a["name"] for a in areas}
        device_area = {d["id"]: d.get("area_id") for d in devices}
        reg = {e["entity_id"]: e for e in entities}
        found: dict[str, dict[str, Any]] = {}
        for eid, st in states.items():
            e, attrs = reg.get(eid, {}), st.get("attributes", {})
            if any(fnmatch.fnmatchcase(eid, p) for p in self.exclude):
                continue
            wanted = (any(fnmatch.fnmatchcase(eid, p) for p in self.include)
                      or attrs.get("device_class") == "battery")   # «скільки заряду в пилососа?»
            if not wanted and (eid.split(".", 1)[0] in SKIP_DOMAINS or e.get("entity_category") in SKIP_CATEGORIES
                               or e.get("hidden_by")):
                continue
            area = e.get("area_id") or device_area.get(e.get("device_id"))
            found[eid] = {"name": attrs.get("friendly_name") or eid, "area": area_name.get(area, ""),
                          "domain": eid.split(".", 1)[0], "device_class": attrs.get("device_class", "")}
        modes = {}
        for eid in (e for e in found if e.startswith("light.") and reg.get(e, {}).get("platform") == "wled"):
            effects = [e for e in states[eid].get("attributes", {}).get("effect_list") or [] if e != "RSVD"]
            if effects:
                device = reg[eid].get("device_id")
                same = [e for e in entities if device and e.get("device_id") == device
                        and e.get("platform") == "wled" and not e.get("disabled_by") and not e.get("hidden_by")
                        and e["entity_id"] in states
                        and not any(fnmatch.fnmatchcase(e["entity_id"], p) for p in self.exclude)]
                modes[eid] = {"effects": effects, **{key: next((e["entity_id"] for e in same if e["entity_id"].startswith(
                    domain + ".") and e.get("translation_key") == tk), "") for key, domain, tk in (
                    ("palette", "select", "color_palette"), ("speed", "number", "speed"),
                    ("intensity", "number", "intensity"))}}
        rooms = {}
        for eid in (e for e in found if e.startswith("vacuum.")):
            try:
                rooms[eid] = await self._vacuum_rooms(eid)
            except Exception as e:  # noqa: BLE001 - not a Roborock or no map yet: no room cleaning for it
                log.info("no rooms for %s: %s", eid, str(e)[:120])
        self.modes = modes
        self.devices, self.rooms, self.read_at, self.error = found, {k: v for k, v in rooms.items() if v}, time.monotonic(), ""
        log.info("home assistant: Жужик sees %d entities", len(found))

    async def _ws(self, *commands: str) -> list[Any]:
        url = re.sub(r"^http", "ws", self.url) + "/api/websocket"
        async with websockets.connect(url, open_timeout=8, max_size=2**24) as ws:
            await ws.recv()   # auth_required
            await ws.send(json.dumps({"type": "auth", "access_token": self.token}))
            if json.loads(await ws.recv()).get("type") != "auth_ok":
                raise RuntimeError("HA rejected the token")
            out = []
            for i, cmd in enumerate(commands, 1):
                await ws.send(json.dumps({"id": i, "type": cmd}))
                while True:
                    msg = json.loads(await asyncio.wait_for(ws.recv(), 10))
                    if msg.get("id") == i:
                        break
                if not msg.get("success"):
                    raise RuntimeError(f"{cmd}: {msg.get('error')}")
                out.append(msg["result"])
            return out

    async def _vacuum_rooms(self, eid: str) -> dict[str, int]:
        """Rooms of a Roborock map (roborock.get_maps): name -> segment id."""
        r = await self.client.post(f"{self.url}/api/services/roborock/get_maps?return_response",
                                   headers=self._headers(), json={"entity_id": eid})
        r.raise_for_status()
        maps = r.json().get("service_response", {}).get(eid, {}).get("maps", [])
        return {name: int(seg) for m in maps for seg, name in (m.get("rooms") or {}).items() if name}

    async def _get(self, path: str) -> Any:
        r = await self.client.get(self.url + path, headers=self._headers())
        r.raise_for_status()
        return r.json()

    def tools(self) -> list[dict[str, Any]]:
        return TOOLS + ([wled.TOOL] if self.modes else [])

    def catalog(self) -> str:
        """The «Дім» block for the model: every entity with its area, grouped by area."""
        if not self.devices:
            return ""
        by_area: dict[str, list[str]] = {}
        for eid, d in sorted(self.devices.items()):
            by_area.setdefault(d["area"] or "без кімнати", []).append(f"{d['name']} ({eid})")
        rooms = "; ".join(f"{a}: {', '.join(v)}" for a, v in by_area.items())
        vac = ""
        for eid, rs in self.rooms.items():
            other = {n: [a for a, t in self.aliases.items() if t.lower() == n.lower()] for n in rs}
            names = ", ".join(n + (f" (також «{'», «'.join(o)}»)" if o else "") for n, o in other.items())
            vac += (f" Кімнати пилососа {self.devices[eid]['name']} ({eid}): {names}; прибрати кімнати: home_control "
                    f"service clean_rooms, data {{\"rooms\": [...], \"repeat\": 1-3}}.")
        return (f"Дім (Home Assistant): ось пристрої, якими ти можеш керувати через home_control і стан яких бачиш "
                f"через home_status. {rooms}.{vac}"
                + (wled.guide(", ".join(f"{self.devices[e]['name']} ({e})" for e in self.modes)) if self.modes else ""))

    # ---------------------------------------------------------------- the tools
    async def run(self, name: str, args: dict[str, Any]) -> str:
        try:
            if name == "home_status":
                ids = args.get("entity_ids") or []
                if ids == ["departure"]:
                    return await self._departure()
                if "notify_when" in args:
                    return await self._watch(ids, args)
                return await self._status(ids)
            if name == "home_control":
                return await self._control(args)
            if name == "light_modes":
                have = {e for m in self.modes.values() for e in m["effects"]}
                return wled.describe(args.get("groups") or [], have)
            return f"unknown tool {name}"
        except httpx.HTTPStatusError as e:
            return f"Home Assistant refused: HTTP {e.response.status_code} {e.response.text[:200]}"
        except Exception as e:  # noqa: BLE001 - the model hears what went wrong and tells the person
            return f"Home Assistant unavailable: {e}"

    async def _clean_rooms(self, eid: str, data: dict[str, Any]) -> str:
        known = self.rooms.get(eid)
        if not known:
            return f"{eid} has no rooms on its map"
        by_name = {n.lower(): n for n in known} | {a: t for a, t in self.aliases.items() if t in known}
        wanted = data.get("rooms") or []
        if isinstance(wanted, str):
            wanted = [wanted]
        names = [by_name.get(str(w).strip().lower()) for w in wanted]
        if not names or None in names:
            return f"unknown room in {wanted}; the rooms are: {', '.join(known)}"
        try:
            repeat = min(3, max(1, int(data.get("repeat") or 1)))
        except (TypeError, ValueError):
            repeat = 1
        segments = list(dict.fromkeys(known[n] for n in names))
        r = await self.client.post(f"{self.url}/api/services/vacuum/send_command", headers=self._headers(),
                                   json={"entity_id": eid, "command": "app_segment_clean",
                                         "params": [{"segments": segments, "repeat": repeat}]})
        r.raise_for_status()
        log.info("home: %s cleans %s x%d", eid, names, repeat)
        return json.dumps({"done": True, "cleaning": names, "repeat": repeat}, ensure_ascii=False)

    # ---------------------------------------------------------------- the modes of a WLED light
    async def _call(self, service: str, data: dict[str, Any]) -> None:
        r = await self.client.post(f"{self.url}/api/services/{service}", headers=self._headers(), json=data)
        r.raise_for_status()

    async def _set_effect(self, eid: str, data: dict[str, Any]) -> str:
        m = self.modes.get(eid)
        if not m:
            return f"{eid} has no modes"
        effect = _named(data.get("effect"), m["effects"])
        if not effect:
            near = difflib.get_close_matches(str(data.get("effect")), m["effects"], 5, 0.4)
            return f"no mode {data.get('effect')!r}" + (f"; close ones: {', '.join(near)}" if near else "; see light_modes")
        states = {s["entity_id"]: s for s in await self._get("/api/states")}
        palettes = states.get(m["palette"], {}).get("attributes", {}).get("options") or []
        palette = _named(data.get("palette") or "Default", palettes)
        if palettes and not palette:
            return f"no palette {data['palette']!r}; the palettes are: {', '.join(palettes)}"
        look: dict[str, Any] = {"effect": effect, "palette": palette}
        for key in ("speed", "intensity"):
            look[key] = _clamp(data.get(key), 0, 255, 128)
        if data.get("brightness_pct") is not None:
            look["brightness"] = round(_clamp(data["brightness_pct"], 1, 100, 50) * 255 / 100)
        if isinstance(data.get("rgb_color"), list) and len(data["rgb_color"]) == 3:
            look["rgb_color"] = [_clamp(c, 0, 255, 0) for c in data["rgb_color"]]
        if time.monotonic() - self.before.get(eid, {}).get("at", -BACK_TTL) >= BACK_TTL:
            st, a = states.get(eid, {}), states.get(eid, {}).get("attributes", {})
            self.before[eid] = {"at": time.monotonic(), "on": st.get("state") == "on", "look": {
                k: v for k, v in {"effect": a.get("effect"), "brightness": a.get("brightness"),
                                  "rgb_color": a.get("rgb_color"),
                                  **{k: states.get(m[k], {}).get("state") for k in ("palette", "speed", "intensity")}
                                  }.items() if v not in (None, "unknown", "unavailable")}}
        await self._show(eid, look)
        return json.dumps({"done": True, **look, "hears_music": effect in wled.HEARS_SOUND}, ensure_ascii=False)

    async def _show(self, eid: str, look: dict[str, Any]) -> None:
        """Palette and speed first, the mode last: the new mode never starts in the old colours."""
        m = self.modes[eid]
        if m["palette"] and look.get("palette"):
            await self._call("select/select_option", {"entity_id": m["palette"], "option": look["palette"]})
        for key in ("speed", "intensity"):
            if m[key] and look.get(key) is not None:
                await self._call("number/set_value", {"entity_id": m[key], "value": float(look[key])})
        await self._call("light/turn_on", {"entity_id": eid, **{
            k: look[k] for k in ("effect", "brightness", "rgb_color") if look.get(k) is not None}})
        log.info("home: light effect applied")

    async def _effect_back(self, eid: str) -> str:
        was = self.before.get(eid)
        if not was or time.monotonic() - was["at"] >= BACK_TTL:
            return "nothing to return to: you have not changed this light's mode lately"
        await self._show(eid, was["look"])
        if not was["on"]:
            await self._call("light/turn_off", {"entity_id": eid})
        self.before.pop(eid, None)
        return json.dumps({"done": True, "on": was["on"], **was["look"]}, ensure_ascii=False)

    async def _departure(self) -> str:
        """Only selected visible devices. Missing readings are reported separately."""
        states = {s["entity_id"]: s.get("state") for s in await self._get("/api/states")}
        attention, unavailable = [], []
        checked = 0
        for eid, device in self.devices.items():
            domain, kind = device["domain"], device["device_class"]
            if domain == "binary_sensor" and kind in ("door", "window", "opening", "garage_door"):
                normal = "off"
            elif domain == "cover" and kind in ("door", "window", "garage", "gate"):
                normal = "closed"
            elif domain == "lock":
                normal = "locked"
            elif domain in ("light", "switch", "fan"):
                normal = "off"
            else:
                continue
            name = " ".join([device["area"], device["name"]]).strip()
            state = states.get(eid)
            if state in (None, "", "unknown", "unavailable"):
                unavailable.append(name)
            else:
                checked += 1
                if state != normal:
                    attention.append({"device": name, "state": state, "kind": kind or domain})
        return json.dumps({"checked": checked, "attention": attention[:20], "total": len(attention),
                           "unavailable": unavailable[:10], "missing": len(unavailable)}, ensure_ascii=False)

    async def _watch(self, ids: list[str], args: dict[str, Any]) -> str:
        if not isinstance(ids, list) or len(ids) != 1 or not isinstance(ids[0], str):
            return "Specify one sensor."
        eid = ids[0]
        if eid not in self.devices or self.devices[eid]["domain"] not in ("binary_sensor", "sensor"):
            return "Choose a visible sensor or binary_sensor."
        target, text = args.get("notify_when"), args.get("announcement")
        if not isinstance(target, str) or not target.strip() or len(target) > 80 or target in ("unknown", "unavailable"):
            return "Specify the exact target state."
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 200:
            return "Provide a short announcement."
        states = {s["entity_id"]: s.get("state") for s in await self._get("/api/states")}
        if states.get(eid) in (None, "unknown", "unavailable"):
            return "Sensor unavailable. No watch created."
        if states[eid] == target:
            return "Already in that state. No watch created."
        if eid in self.watches or len(self.watches) >= 10:
            return "Already watching this device or watch limit reached."
        self.watches[eid] = (target, text.strip(), time.monotonic() + 86400)
        return "Watching for this transition until server restart or 24 hours."

    async def check_watches(self) -> list[str]:
        for eid, (_, _, expires) in list(self.watches.items()):
            if eid not in self.devices or time.monotonic() >= expires:
                del self.watches[eid]
        if not self.watches:
            return []
        watching = self.watches.copy()
        states = {s["entity_id"]: s.get("state") for s in await self._get("/api/states")}
        announcements = []
        for eid, (target, text, _) in watching.items():
            if eid in self.devices and states.get(eid) == target and self.watches.get(eid) == watching[eid]:
                del self.watches[eid]
                announcements.append(text)
        return announcements

    async def _status(self, ids: list[str]) -> str:
        wanted = [i for i in ids if i in self.devices][:10]
        if not wanted:   # never the whole house: that is thousands of tokens nobody asked for
            return "name the devices: give their entity ids from the «Дім» list"
        states = {s["entity_id"]: s for s in await self._get("/api/states")}
        rows = []
        for eid in wanted:
            s = states.get(eid)
            if not s:
                continue
            attrs = {k: s["attributes"][k] for k in KEEP_ATTRS if k in s.get("attributes", {})}
            rows.append({"entity_id": eid, "name": self.devices[eid]["name"], "state": s["state"], **attrs})
        return json.dumps(rows, ensure_ascii=False)

    async def _control(self, a: dict[str, Any]) -> str:
        eid, service = str(a.get("entity_id", "")), str(a.get("service", ""))
        if eid not in self.devices:
            return f"{eid} is not in the house list (no such entity in Home Assistant)"
        domain = eid.split(".", 1)[0]
        service = service.split(".", 1)[-1]
        if not re.fullmatch(r"[a-z_]+", service):
            return f"bad service name {service!r}"
        if domain in READ_ONLY:
            return f"{eid} can only be read"
        if service == "clean_rooms":
            return await self._clean_rooms(eid, dict(a.get("data") or {}))
        if service == "set_effect":
            return await self._set_effect(eid, dict(a.get("data") or {}))
        if service == "effect_back":
            return await self._effect_back(eid)
        risky = (service in RISKY_SERVICES and (domain != "cover" or self.devices[eid]["device_class"] in RISKY_COVERS)) \
            or (domain in RISKY_DOMAINS and service not in {"lock", "alarm_arm_away", "alarm_arm_home", "alarm_arm_night"})
        if risky and not a.get("confirmed"):
            return "needs confirmation: ask the person to confirm this action first, then call again with confirmed=true"
        data = dict(a.get("data") or {})
        data["entity_id"] = eid
        r = await self.client.post(f"{self.url}/api/services/{domain}/{service}", headers=self._headers(), json=data)
        r.raise_for_status()
        log.info("home: %s.%s %s%s", domain, service, eid, " (confirmed)" if risky else "")
        changed = [s for s in r.json() if s.get("entity_id") == eid]
        return json.dumps({"done": True, "state": changed[0]["state"] if changed else None}, ensure_ascii=False)


def _named(wanted: Any, names: list[str]) -> str:
    """The name as the device spells it, however the model wrote its capitals; "" when there is none."""
    return next((n for n in names if n.lower() == str(wanted or "").strip().lower()), "")


def _clamp(value: Any, low: int, high: int, default: int) -> int:
    try:
        return min(high, max(low, int(float(value))))
    except (TypeError, ValueError, OverflowError):
        return default
