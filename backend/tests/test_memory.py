import json
import time

from app.memory import PeopleMemory


def test_last_talk_reads_exchanges_saved_under_old_names(tmp_path):
    """Files written before a rename keep the old key (lumpi/zhuzhyk/shushyk); a turn must not fail on them."""
    path = tmp_path / "people.json"
    path.write_text(json.dumps({"Оля": {"facts": [], "seen": time.time() - 60, "recent": [
        {"who": "Оля", "user": "привіт", "lumpi": "привіт, Олю"},
        {"who": "Оля", "user": "як справи", "zhuzhyk": "чудово"},
        {"who": "Оля", "user": "що нового", "shushyk": "сніг іде"},
        {"who": "Оля", "user": "бувай"},
    ]}}, ensure_ascii=False), encoding="utf-8")
    _, recent = PeopleMemory(path).last_talk("Оля")
    assert recent == ["Оля: привіт — ти: привіт, Олю", "Оля: як справи — ти: чудово",
                      "Оля: що нового — ти: сніг іде", "Оля: бувай — ти: "]


def test_new_exchanges_use_a_name_neutral_key(tmp_path):
    path = tmp_path / "people.json"
    mem = PeopleMemory(path)
    mem.remember_exchange("Оля", "привіт", "привіт!")
    saved = json.loads(path.read_text(encoding="utf-8"))["Оля"]["recent"][-1]
    assert saved == {"who": "Оля", "user": "привіт", "reply": "привіт!"}
    assert PeopleMemory(path).last_talk("Оля")[1] == ["Оля: привіт — ти: привіт!"]
