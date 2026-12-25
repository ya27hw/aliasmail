from datetime import datetime, timezone

from app.contacts import ensure_person_email, get_contact_state, get_or_create_reverse_alias
from tests.fakes import FakeSL

NOW = datetime(2026, 10, 14, 9, 0, tzinfo=timezone.utc)


def test_creates_link_once_then_reuses_it(seeded):
    sl = FakeSL()
    first = get_or_create_reverse_alias(
        seeded, person_email_id=1, sl_alias_id=7, contact_email="mom@x.com",
        display_name="Mom", sl=sl, now=NOW)
    second = get_or_create_reverse_alias(
        seeded, person_email_id=1, sl_alias_id=7, contact_email="mom@x.com",
        display_name="Mom", sl=sl, now=NOW)
    assert first == second == "re@sl.example"
    assert sl.calls == 1
    assert seeded.execute("SELECT COUNT(*) FROM contact_links").fetchone()[0] == 1


def test_ensure_person_email_creates_once_per_address(db):
    first = ensure_person_email(db, address="Mom@X.com", display_name="Mom")
    second = ensure_person_email(db, address="mom@x.com")
    assert first == second
    assert db.execute("SELECT COUNT(*) FROM people").fetchone()[0] == 1
    assert db.execute("SELECT name FROM people").fetchone()[0] == "Mom"


def test_reused_flag_comes_from_simplelogin_and_is_stored(seeded):
    get_or_create_reverse_alias(
        seeded, person_email_id=1, sl_alias_id=7, contact_email="mom@x.com",
        display_name="Mom", sl=FakeSL(existed=True), now=NOW)
    state = get_contact_state(seeded, person_email_id=1, sl_alias_id=7)
    assert state == {"reverse_alias_address": "re@sl.example", "reused": True}
