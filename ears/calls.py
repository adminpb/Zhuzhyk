"""His name in what Whisper heard over music: «…lovely day Жужику, далі» → the words from his name on."""

from __future__ import annotations

import re

# the same ways Whisper mishears it as CALLED in frontend/src/main.js
NAME = re.compile(r"(?<![а-яіїєґ])(?:жу+[жчш]+[иіеєы]+к|в?ужик|ж?ножику|шу[шж]ик|жуджик)[а-яіїєґ]*|zhuzh\w*", re.I)
# right after the name, and nothing to wait for. «вимкни» is not here: it may be «вимкни світло»
SIMPLE = re.compile(r"^[\s,.!?…:;-]*(далі|дальше|наступн[а-яіїєґ]*|стоп|пауза|паузу)(?![а-яіїєґ])", re.I)


def called(text: str) -> tuple[str, bool] | None:
    """(the words from the last time his name is said, it is a simple word to obey at once), or None."""
    names = list(NAME.finditer(text or ""))
    if not names:
        return None
    m = names[-1]
    simple = SIMPLE.match(text[m.end():])
    if simple:
        return f"Жужику, {simple.group(1).lower()}", True
    return text[m.start():].strip(), False
