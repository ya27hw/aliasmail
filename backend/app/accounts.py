from __future__ import annotations

import sqlite3

from app.crypto import SecretBox
from app.imap_client import ImapConfig
from app.smtp_sender import SmtpConfig
from app.store import get_secret, put_secret

ACCOUNT_FIELDS = ("email", "from_name", "smtp_host", "smtp_port", "smtp_tls", "smtp_username",
                  "imap_enabled", "imap_host", "imap_port", "imap_security", "imap_login", "imap_username")


def _secret_names(account_id: int) -> tuple[str, str]:
    return f"account_{account_id}_smtp_password", f"account_{account_id}_imap_password"


def _is_set(conn: sqlite3.Connection, key: str) -> bool:
    return conn.execute("SELECT 1 FROM secrets WHERE key = ?", (key,)).fetchone() is not None


# A saved password goes to the host and login it was saved for. Changing any of these fields clears the passwords.
CONNECTION_FIELDS = ("smtp_host", "smtp_port", "smtp_tls", "smtp_username", "imap_enabled", "imap_host", "imap_port",
                     "imap_security", "imap_login", "imap_username")


class PasswordNotSaved(ValueError):
    """The account has a login but no saved password. Changing its host or login clears the saved password."""

    def __init__(self) -> None:
        super().__init__("The password is not saved for this account. Type it again under Accounts.")


def clear_passwords(conn: sqlite3.Connection, account_id: int) -> None:
    for name in _secret_names(account_id):
        conn.execute("DELETE FROM secrets WHERE key = ?", (name,))
    conn.commit()


def save_account(conn: sqlite3.Connection, box: SecretBox, data: dict, *, account_id: int | None = None,
                 is_default: bool = False, smtp_password: str | None = None,
                 imap_password: str | None = None) -> int:
    """Creates or updates one account. A None password leaves the stored one alone."""
    values = [data[name] for name in ACCOUNT_FIELDS]
    if account_id is None:
        marks = ", ".join("?" * len(ACCOUNT_FIELDS))
        cur = conn.execute(f"INSERT INTO accounts ({', '.join(ACCOUNT_FIELDS)}) VALUES ({marks})", values)
        account_id = int(cur.lastrowid)
    else:
        sets = ", ".join(f"{name} = ?" for name in ACCOUNT_FIELDS)
        conn.execute(f"UPDATE accounts SET {sets} WHERE id = ?", (*values, account_id))
    no_default_yet = conn.execute("SELECT COUNT(*) FROM accounts WHERE is_default = 1").fetchone()[0] == 0
    if is_default or no_default_yet:
        conn.execute("UPDATE accounts SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END", (account_id,))
    conn.commit()
    smtp_name, imap_name = _secret_names(account_id)
    if smtp_password is not None:
        put_secret(conn, box, smtp_name, smtp_password)
    if imap_password is not None:
        put_secret(conn, box, imap_name, imap_password)
    return account_id


def get_account(conn: sqlite3.Connection, account_id: int) -> dict | None:
    row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    if row is None:
        return None
    smtp_name, imap_name = _secret_names(account_id)
    out = dict(row)
    out["is_default"] = bool(out["is_default"])
    out["imap_enabled"] = bool(out["imap_enabled"])
    out["smtp_password_set"] = _is_set(conn, smtp_name)
    out["imap_password_set"] = _is_set(conn, imap_name)
    return out


def list_accounts(conn: sqlite3.Connection) -> list[dict]:
    ids = [r[0] for r in conn.execute("SELECT id FROM accounts ORDER BY id")]
    return [get_account(conn, account_id) for account_id in ids]


def delete_account(conn: sqlite3.Connection, account_id: int) -> None:
    """Removes the account, its passwords and its cached inbox mail, in this app only.

    Sends keep their text (sends.account_id becomes NULL). Nothing changes on any mail server.
    """
    was_default = conn.execute("SELECT is_default FROM accounts WHERE id = ?", (account_id,)).fetchone()
    for name in _secret_names(account_id):
        conn.execute("DELETE FROM secrets WHERE key = ?", (name,))
    conn.execute("DELETE FROM inbox_messages WHERE account_id = ?", (account_id,))
    conn.execute("DELETE FROM imap_state WHERE account_id = ?", (account_id,))
    conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
    if was_default is not None and was_default[0]:
        conn.execute("UPDATE accounts SET is_default = 1 WHERE id = (SELECT MIN(id) FROM accounts)")
    conn.commit()


def imap_config_for(conn: sqlite3.Connection, box: SecretBox, account_id: int) -> ImapConfig:
    row = get_account(conn, account_id)
    if row is None:
        raise KeyError(f"no account {account_id}")
    smtp_name, imap_name = _secret_names(account_id)
    if row["imap_login"] == "same":
        username, secret_name = row["smtp_username"], smtp_name
    else:
        username, secret_name = row["imap_username"], imap_name
    password = get_secret(conn, box, secret_name) or ""
    return ImapConfig(host=row["imap_host"], port=row["imap_port"], security=row["imap_security"],
                      username=username, password=password)


def smtp_config_for(conn: sqlite3.Connection, box: SecretBox, account_id: int) -> SmtpConfig:
    row = get_account(conn, account_id)
    if row is None:
        raise KeyError(f"no account {account_id}")
    password = get_secret(conn, box, _secret_names(account_id)[0]) or ""
    if row["smtp_username"] and not password:
        raise PasswordNotSaved()
    return SmtpConfig(host=row["smtp_host"], port=row["smtp_port"], username=row["smtp_username"],
                      password=password, tls_mode=row["smtp_tls"])
