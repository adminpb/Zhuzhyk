from calls import called


def test_simple_words_right_after_his_name():
    for heard, want in [("a lovely day Жужику, далі", "Жужику, далі"), ("Жужику далі, lovely day", "Жужику, далі"),
                        ("Жужику, стоп.", "Жужику, стоп"), ("Жужік! Наступну пісню", "Жужику, наступну"),
                        ("Жужику, га? Жужику, пауза", "Жужику, пауза")]:
        assert called(heard) == (want, True), heard


def test_everything_else_is_heard_to_the_end():
    for heard, want in [("stand by me Жужику, вимкни світло", "Жужику, вимкни світло"), ("ла-ла Жужику", "Жужику"),
                        ("Жужику, далібор", "Жужику, далібор"), ("Жужику, зроби тихіше", "Жужику, зроби тихіше")]:
        assert called(heard) == (want, False), heard


def test_songs_are_not_calls():
    for heard in ["", "Дякую за перегляд!", "Then I look at you", "дружик мій", "служик"]:
        assert called(heard) is None, heard
