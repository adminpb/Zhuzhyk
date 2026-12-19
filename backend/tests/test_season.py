from datetime import date

from app import season


def test_decorated_only_in_the_holidays():
    assert season.festive(date(2026, 12, 1)) and season.festive(date(2027, 1, 14))
    assert not season.festive(date(2026, 11, 30)) and not season.festive(date(2027, 1, 15))
    assert season.note(date(2027, 2, 1)) == ""


def test_counts_down_to_christmas():
    assert "6 днів" in season.note(date(2026, 12, 19))
    assert "2 дні" in season.note(date(2026, 12, 23))
    assert "Святвечір" in season.note(date(2026, 12, 24))
    assert "Новий рік" in season.note(date(2027, 1, 1))
