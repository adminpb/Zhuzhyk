"""The winter holidays: from December 1 to January 14 Жужик's little house is decorated (the TV page shows
a Santa hat, a fir sprig with baubles and a garland on the window: frontend/src/season.js, same dates),
and he knows it."""

from __future__ import annotations

from datetime import date

DECOR = ("Ти сам прикрасив свою хатинку до свят: на тобі червона новорічна шапочка з помпоном, на вікні "
         "спокійно блимає різнокольорова гірлянда, а над календарем висить гілочка ялинки з кульками.")


def festive(d: date) -> bool:
    return d.month == 12 or (d.month == 1 and d.day <= 14)


def note(d: date) -> str:
    """A line for the context note, or "" outside the season."""
    if not festive(d):
        return ""
    if d.month == 12 and d.day < 24:
        days = 25 - d.day
        when = f"До Різдва (25 грудня) {days} {_days(days)}, далі Новий рік. Ти чекаєш свят і тихо цьому радієш."
    elif d.month == 12 and d.day == 24:
        when = "Сьогодні Святвечір, завтра Різдво."
    elif d.month == 12 and d.day == 25:
        when = "Сьогодні Різдво."
    elif d.month == 12 and d.day < 31:
        days = 32 - d.day
        when = f"Різдво вже минуло, до Нового року {days} {_days(days)}."
    elif d.month == 12:
        when = "Сьогодні 31 грудня: увечері зустрічають Новий рік."
    elif d.day == 1:
        when = "Сьогодні Новий рік."
    elif d.day == 6:
        when = "Сьогодні Водохреще."
    elif d.day == 14:
        when = "Сьогодні Старий Новий рік, останній день свят: завтра прикраси знімеш."
    else:
        when = "Тривають новорічні свята."
    return f"{DECOR} {when} Згадуй про це природно і лише коли доречно, не в кожній відповіді."


def _days(n: int) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return "день"
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return "дні"
    return "днів"
