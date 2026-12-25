from app.accounts import delete_account, get_account, list_accounts, save_account, smtp_config_for
from app.crypto import SecretBox
from app.store import get_secret, put_secret


def base(email: str, **over) -> dict:
    data = {"email": email, "from_name": "", "smtp_host": "smtp.example.net", "smtp_port": 587,
            "smtp_tls": "starttls", "smtp_username": email, "imap_enabled": 0, "imap_host": "",
            "imap_port": 993, "imap_security": "ssl", "imap_login": "same", "imap_username": ""}
    data.update(over)
    return data


def test_account_round_trip_has_no_passwords(db):
    account_id = save_account(db, SecretBox("master"), base("me@example.org"), smtp_password="pw-1")
    row = get_account(db, account_id)
    assert row["email"] == "me@example.org"
    assert row["smtp_password_set"] is True
    assert "pw-1" not in repr(row)


def test_passwords_are_sealed_per_account(db):
    box = SecretBox("master")
    account_id = save_account(db, box, base("me@example.org"), smtp_password="pw-1")
    raw = db.execute("SELECT sealed FROM secrets WHERE key = ?", (f"account_{account_id}_smtp_password",)).fetchone()[0]
    assert "pw-1" not in raw
    assert get_secret(db, box, f"account_{account_id}_smtp_password") == "pw-1"


def test_only_one_account_is_default(db):
    box = SecretBox("master")
    first = save_account(db, box, base("a@example.org"))
    second = save_account(db, box, base("b@example.org"), is_default=True)
    assert [a["id"] for a in list_accounts(db) if a["is_default"]] == [second]
    assert first != second


def test_delete_removes_only_that_accounts_secrets(db):
    box = SecretBox("master")
    put_secret(db, box, "sl_api_key", "key")
    doomed = save_account(db, box, base("a@example.org"), smtp_password="pw-a", imap_password="pw-b")
    keep = save_account(db, box, base("b@example.org"), smtp_password="pw-c")
    delete_account(db, doomed)
    keys = {r[0] for r in db.execute("SELECT key FROM secrets")}
    assert keys == {"sl_api_key", f"account_{keep}_smtp_password"}


def test_smtp_config_for_account_carries_the_unsealed_password(db):
    box = SecretBox("master")
    account_id = save_account(db, box, base("me@example.org"), smtp_password="pw-1")
    cfg = smtp_config_for(db, box, account_id)
    assert (cfg.host, cfg.port, cfg.tls_mode, cfg.username, cfg.password) == (
        "smtp.example.net", 587, "starttls", "me@example.org", "pw-1")
