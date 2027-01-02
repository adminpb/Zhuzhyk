"""His name in what Whisper heard over music: «…lovely day Жужику, далі» → the words from his name on."""

from __future__ import annotations

import re

# the same ways Whisper mishears it as CALLED in frontend/src/main.js
NAME = re.compile(r"(?<![а-яіїєґ])(?:жу+[жчш]+[иіеєы]+к|в?ужик|ж?ножику|шу[шж]ик|жуджик)[а-яіїєґ]*|zhuzh\w*", re.I)
# right after the name, and nothing to wait for. «вимкни» is not here: it may be «вимкни світло»
SIMPLE = re.compile(r"^[\s,.!?…:;-]*(далі|дальше|стоп|пауза|паузу)(?![а-яіїєґ])", re.I)
# «наступна» alone is «далі» too, but it may go on: «наступна зупинка», «наступного тижня буде дощ?»
MAYBE_NEXT = re.compile(r"^[\s,.!?…:;-]*наступ(?:н(?:а|у|ий|ій|е)|ло)[\s,.!?…:;-]*$", re.I)
# «включай іншу пісню», «давай наступний трек»: the same as «далі»
NEXT = re.compile(r"^[\s,.!?…:;-]*(?:(?:давай|включи|включай|увімкни|вмикай|постав|грай)\s+)?(?:інш|наступ[нл])[а-яіїєґ]*\s+(?:пісн|трек|композиц)", re.I)


def called(text: str, whole: bool = False) -> tuple[str, bool] | None:
    """(the words from the last time his name is said, it is a simple word to obey at once), or None.
    whole: the finished phrase, from the first time (people say his name at the end too)."""
    names = list(NAME.finditer(text or ""))
    if not names:
        return None
    m = names[0 if whole else -1]
    if NEXT.match(text[m.end():]):
        return "Жужику, далі", True
    simple = SIMPLE.match(text[m.end():])
    if simple:
        return f"Жужику, {simple.group(1).lower()}", True
    return text[m.start():].strip(), False


def maybe_next(text: str) -> bool:
    """So far he was told only «наступна»: a skip, if nothing more follows."""
    names = list(NAME.finditer(text or ""))
    return bool(names) and bool(MAYBE_NEXT.match(text[names[-1].end():]))
