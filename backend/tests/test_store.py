from app.crypto import SecretBox
from app.store import get_secret, get_setting, put_secret, save_alias, set_setting


def test_setting_round_trip_with_default(db):
    set_setting(db, "sl_base_url", "https://app.simplelogin.io")
    assert get_setting(db, "sl_base_url") == "https://app.simplelogin.io"
    assert get_setting(db, "missing", "fallback") == "fallback"


def test_secret_is_sealed_at_rest(db):
    box = SecretBox("master")
    put_secret(db, box, "sl_api_key", "very-secret-value")
    raw = db.execute("SELECT sealed FROM secrets WHERE key = ?", ("sl_api_key",)).fetchone()[0]
    assert "very-secret-value" not in raw
    assert get_secret(db, box, "sl_api_key") == "very-secret-value"
    assert get_secret(db, box, "smtp_password") is None


def test_save_alias_updates_the_enabled_flag(db):
    save_alias(db, {"sl_alias_id": 3, "email": "a@sl.example", "enabled": 1}, "2026-10-14T00:00:00+00:00")
    save_alias(db, {"sl_alias_id": 3, "email": "a@sl.example", "enabled": 0}, "2026-10-14T01:00:00+00:00")
    assert db.execute("SELECT enabled FROM aliases WHERE sl_alias_id = 3").fetchone()[0] == 0
