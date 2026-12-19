from app.sessions import SessionStore


def test_full_history_drops_its_older_half_at_once():
    store = SessionStore(max_turns=4, ttl_seconds=60, default_language="uk")
    s = store.get_or_create(None)
    starts = []
    for i in range(12):
        store.append_turn(s, f"u{i}", f"a{i}")
        starts.append(s.history[0]["content"])
        assert len(s.history) <= 8 and s.history[0]["role"] == "user"
    # the start of the conversation (what Claude caches) changes only when it is cut, not every turn
    assert starts == ["u0", "u0", "u0", "u0", "u3", "u3", "u3", "u6", "u6", "u6", "u9", "u9"]
