"""Small, explicit Ukrainian commands handled before the model. No tool selection by free text.

What the rules do not fully understand goes to the model untouched: nothing is done by halves here. Only without a
model (LOCAL_ONLY) he asks to say it more exactly.
"""

import json
import re
from datetime import datetime, timedelta

from .alarm import Alarm, next_occurrence
from .contract import AssistantReply, normalize_hhmm
from .house import House
from .timers import Timers

NUMBERS = {
    "один": 1, "одну": 1, "одна": 1, "дві": 2, "два": 2, "три": 3, "чотири": 4, "п'ять": 5,
    "шість": 6, "сім": 7, "вісім": 8, "дев'ять": 9, "десять": 10, "одинадцять": 11,
    "дванадцять": 12, "п'ятнадцять": 15, "двадцять": 20, "тридцять": 30, "сорок": 40,
    "сорок п'ять": 45, "п'ятдесят": 50, "шістдесят": 60,
}
HOURS = ("нульовій", "першій", "другій", "третій", "четвертій", "п'ятій", "шостій", "сьомій",
         "восьмій", "дев'ятій", "десятій", "одинадцятій", "дванадцятій")
UNITS = {"сек": 1, "хв": 60, "год": 3600}
DURATION = re.compile(r"([0-9]{1,5}|[а-яіїєґ' ]{1,22}?)(?: (сек(?:унд[ауи]?)?|хв(?:илин[ауи]?)?|год(?:ин[ауи]?)?))?")
ALIASES = {"пасту": "паста", "пасти": "паста", "чаю": "чай", "каву": "кава", "кави": "кава",
           "яєць": "яйця", "рису": "рис", "піцу": "піца", "піци": "піца"}
FOOD = {"паста", "чай", "кава", "яйця", "рис", "піца"}
ROOMS = {"кухні": "кухня", "спальні": "спальня", "вітальні": "вітальня", "кабінеті": "кабінет",
         "ванній": "ванна", "коридорі": "коридор", "передпокої": "передпокій", "дитячій": "дитяча"}


def normalize(text: str) -> str:
    return " ".join(text.casefold().replace("’", "'").replace("ʼ", "'").split()).strip(" .!?")


def duration(text: str, previous: int = 0) -> tuple[int, int]:
    match = DURATION.fullmatch(text)
    if not match:
        return 0, 0
    number, unit = match.groups()
    value = int(number) if number.isdecimal() else NUMBERS.get(number, 0)
    multiplier = next((size for prefix, size in UNITS.items() if unit and unit.startswith(prefix)), previous)
    return value * multiplier, multiplier


def timer_batch(text: str) -> list[dict] | None:
    """Only named timers or kitchen nouns. No partial execution of compound requests."""
    start = re.fullmatch(r"(?:постав|запусти|встанови) (.+)", text)
    if not start:
        return None
    items = []
    unit = 0
    for part in re.split(r",? (?:і|й|та) |, ", start[1]):
        name, sep, amount = part.partition(" на ")
        explicit = name == "таймер" or name.startswith("таймер ")
        name = name.removeprefix("таймер ").strip(" «»")
        name = ALIASES.get(name, name)
        if not explicit and name not in FOOD:
            return [] if items else None
        seconds, unit = duration(amount, unit)
        if not sep or not 1 <= seconds <= 86400 or not re.fullmatch(r"[\w' -]{1,40}", name):
            return []
        items.append({"name": name.capitalize(), "seconds": seconds})
    return items


def remaining(seconds: int) -> str:
    minutes, sec = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return " ".join(f"{value} {unit}" for value, unit in ((hours, "год"), (minutes, "хв"), (sec, "с")) if value)


class LocalCommands:
    def __init__(self, alarm: Alarm, timers: Timers, house: House, local_only: bool = False):
        self.alarm, self.timers, self.house, self.local_only = alarm, timers, house, local_only

    def _unsure(self, hint: str) -> AssistantReply | None:
        return AssistantReply(text=hint) if self.local_only else None

    async def reply(self, raw: str, who: str = "") -> AssistantReply | None:
        text = re.sub(r"^жужик[у]?,? ", "", normalize(raw)).removesuffix(" будь ласка").rstrip(",")
        now = self.alarm.now_ms()
        home = datetime.fromtimestamp(now / 1000, self.alarm.tz)
        if text in ("котра година", "скільки часу", "який зараз час"):
            return AssistantReply(text=f"Зараз {home:%H:%M}.")
        if text in ("яка сьогодні дата", "яке сьогодні число"):
            return AssistantReply(text=f"Сьогодні {home:%d.%m.%Y}.")
        if text in ("на котру будильник", "коли будильник", "коли мені вставати"):
            value = self.alarm.payload()["time"]
            return AssistantReply(text=f"Будильник на {value}." if value else "Будильника немає.")
        if text in ("скасуй будильник", "вимкни будильник", "прибери будильник"):
            return self._alarm(None, who)
        wake = re.fullmatch(r"(?:розбуди(?: мене)?|(?:постав|встанови) будильник) (.+)", text)
        if wake:
            if wake[1].startswith("через "):
                seconds, _ = duration(wake[1][6:])
                if not 60 <= seconds <= 86400:
                    return self._unsure("Уточни час пробудження, наприклад, через десять хвилин.")
                return self._alarm(now + seconds * 1000, who)
            at = re.fullmatch(r"(завтра )?(?:о|об|на) (.+)", wake[1])
            if at and (at[2] in HOURS or re.fullmatch(r"[0-9]{1,2}(?:[:.][0-9]{2})?", at[2])):
                value = f"{HOURS.index(at[2])}:00" if at[2] in HOURS else at[2]
                hhmm = normalize_hhmm(value + ":00" if value.isdecimal() else value)
                if not hhmm:
                    return AssistantReply(text="Уточни час у форматі від 00:00 до 23:59.")
                deadline = next_occurrence(hhmm, now, self.alarm.tz)
                if at[1]:
                    hour, minute = map(int, hhmm.split(":"))
                    target = (home + timedelta(days=1)).replace(hour=hour, minute=minute, second=0, microsecond=0)
                    deadline = int(target.timestamp() * 1000)
                if datetime.fromtimestamp(deadline / 1000, self.alarm.tz).strftime("%H:%M") != hhmm:
                    return AssistantReply(text="Через перехід годинника такого часу немає. Обери інший.")
                return self._alarm(deadline, who)
        batch = timer_batch(text)
        if batch is not None:
            if not batch:
                return self._unsure("Нічого не запустив. Скажи назву й тривалість кожного таймера.")
            return await self._timers("start", batch)
        if text in ("таймери", "які таймери", "покажи таймери", "скільки залишилося"):
            return await self._timers("list")
        query = re.fullmatch(r"скільки (?:залишилось|залишилося|лишилося|лишилось) до (?:таймера )?(.+)", text)
        if query:
            return await self._timers("list", name=query[1])
        cancel = re.fullmatch(r"(?:скасуй|зупини|прибери) (таймер(?: .+)?|[а-яіїєґ']+)", text)
        if cancel and (cancel[1] == "таймер" or cancel[1].startswith("таймер ")
                       or ALIASES.get(cancel[1], cancel[1]) in FOOD):
            return await self._timers("cancel", name=cancel[1].removeprefix("таймер "))
        light = re.fullmatch(r"(увімкни|ввімкни|вимкни) світло(?: (?:у |в |на )?(.+))?", text)
        if light:
            return await self._light(light[1] != "вимкни", light[2] or "")
        return None

    def _alarm(self, deadline: int | None, who: str) -> AssistantReply:
        if not self.alarm.set_local(deadline, who):
            return AssistantReply(text="Не вдалося зберегти зміну будильника.")
        if deadline is None:
            return AssistantReply(text="Будильник вимкнено.", command="cancel_alarm")
        return AssistantReply(text=f"Розбуджу о {self.alarm.time}.", command="set_alarm",
                              alarm_time=self.alarm.time, alarm_message=self.alarm.message)

    async def _timers(self, action: str, items=None, name: str = "") -> AssistantReply | None:
        name = name.strip(" «»")
        name = ALIASES.get(name, name)
        if action == "cancel":
            items = [{"name": name}]
        result = await self.timers.run({"action": action, "items": items})
        if not result.startswith("{"):
            # Nothing was changed: an unknown name («Скасуй таймер»), a name in use, or the storage.
            return self._unsure("Не зміг оновити таймери. Перевір назви, тривалість і доступність сховища.")
        if action == "cancel":
            return AssistantReply(text=f"Скасував таймер «{name}».")
        active = json.loads(result)["active"]
        if not active:
            return AssistantReply(text="Активних таймерів немає.")
        entries = [f"{t['name']} — {remaining(t['seconds_left'])}" for t in active
                   if not name or normalize(t["name"]) == name]
        if not entries:   # «до пирога»: the rules do not know every case form, so they must not say it is not there
            return self._unsure("Такого таймера немає.")
        return AssistantReply(text="Таймери. " + ", ".join(entries) + ".")

    async def _light(self, on: bool, target: str) -> AssistantReply | None:
        if not self.house.enabled:
            return AssistantReply(text="Home Assistant не підключено.")
        await self.house.refresh()
        if self.house.error:
            return AssistantReply(text="Не вдалося перевірити пристрої дому.")
        matches = []
        for eid, device in self.house.devices.items():
            if device["domain"] != "light":
                continue
            area, name = normalize(device["area"]), normalize(device["name"])
            if (not target or target in (area, name, name.removeprefix("світло "), f"{area} {name}".strip())
                    or ROOMS.get(target) == area):
                matches.append(eid)
        if len(matches) != 1:
            return self._unsure("Назви одну лампу точніше. Світло залишив як було.")
        result = await self.house.run("home_control", {"entity_id": matches[0],
                                                       "service": "turn_on" if on else "turn_off"})
        if not result.startswith("{") or not json.loads(result).get("done"):
            return AssistantReply(text="Не вдалося передати команду освітленню.")
        return AssistantReply(text="Надіслав команду ввімкнути світло." if on else "Надіслав команду вимкнути світло.")
