from calls import called, maybe_next


def test_simple_words_right_after_his_name():
    for heard, want in [("a lovely day Жужику, далі", "Жужику, далі"), ("Жужику далі, lovely day", "Жужику, далі"),
                        ("Жужику, стоп.", "Жужику, стоп"), ("Жужік! Наступну пісню", "Жужику, далі"),
                        ("Жужику, включай іншу пісню.", "Жужику, далі"), ("Жужику, давай наступний трек", "Жужику, далі"),
                        ("Жужику, га? Жужику, пауза", "Жужику, пауза")]:
        assert called(heard) == (want, True), heard


def test_everything_else_is_heard_to_the_end():
    for heard, want in [("stand by me Жужику, вимкни світло", "Жужику, вимкни світло"), ("ла-ла Жужику", "Жужику"),
                        ("Жужику, далібор", "Жужику, далібор"), ("Жужику, інше питання", "Жужику, інше питання"),
                        ("Жужику, включи іншу лампу", "Жужику, включи іншу лампу"), ("Жужику, зроби тихіше", "Жужику, зроби тихіше")]:
        assert called(heard) == (want, False), heard


def test_next_alone_waits_for_what_may_follow():
    for heard in ["Жужику, наступна", "ла-ла Жужику наступну.", "Жужику наступло."]:
        assert called(heard)[1] is False and maybe_next(heard), heard
    for heard in ["Жужику, наступного тижня буде дощ?", "Жужику, наступний автобус коли", "Жужику, наступного", "наступна",
                  "Жужику, далі"]:
        assert not maybe_next(heard), heard
    assert called("Жужику, наступного тижня буде дощ?") == ("Жужику, наступного тижня буде дощ?", False)


def test_the_whole_phrase_is_kept_when_his_name_ends_it():
    assert called("ла-ла Жужику, постав щось веселе, Жужику", whole=True) == ("Жужику, постав щось веселе, Жужику", False)


def test_songs_are_not_calls():
    for heard in ["", "Дякую за перегляд!", "Then I look at you", "дружик мій", "служик"]:
        assert called(heard) is None, heard
