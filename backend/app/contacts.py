from __future__ import annotations

import sqlite3
from datetime import datetime

from app.simplelogin import SimpleLoginClient


def get_or_create_reverse_alias(
    conn: sqlite3.Connection,
    *,
    person_email_id: int,
    sl_alias_id: int,
    contact_email: str,
    display_name: str,
    sl: SimpleLoginClient,
    now: datetime,
) -> str:
    """Returns the reverse address for (person email, alias), creating it at most once."""
    row = conn.execute(
        "SELECT reverse_alias_address FROM contact_links WHERE person_email_id = ? AND sl_alias_id = ?",
        (person_email_id, sl_alias_id),
    ).fetchone()
    if row is not None:
        return row["reverse_alias_address"]
    result = sl.ensure_contact(sl_alias_id, contact_email, display_name)
    conn.execute(
        "INSERT INTO contact_links (person_email_id, sl_alias_id, sl_contact_id, reverse_alias_address, existed, synced_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (person_email_id, sl_alias_id, result.contact_id, result.reverse_alias_address, int(result.existed), now.isoformat()),
    )
    conn.commit()
    return result.reverse_alias_address


def ensure_person_email(conn: sqlite3.Connection, *, address: str, display_name: str = "") -> int:
    """Returns the person-email id for an address, creating the person on first use. Case-insensitive."""
    address = address.strip().lower()
    row = conn.execute("SELECT id FROM person_emails WHERE email = ?", (address,)).fetchone()
    if row is not None:
        return int(row["id"])
    cur = conn.execute("INSERT INTO people (name) VALUES (?)", (display_name or address,))
    person_id = int(cur.lastrowid)
    cur = conn.execute("INSERT INTO person_emails (person_id, email) VALUES (?, ?)", (person_id, address))
    conn.commit()
    return int(cur.lastrowid)


def get_contact_state(conn: sqlite3.Connection, *, person_email_id: int, sl_alias_id: int) -> dict | None:
    """The stored reverse address for (address, alias), with SimpleLogin's reused flag. None if not created."""
    row = conn.execute(
        "SELECT reverse_alias_address, existed FROM contact_links WHERE person_email_id = ? AND sl_alias_id = ?",
        (person_email_id, sl_alias_id),
    ).fetchone()
    if row is None:
        return None
    return {"reverse_alias_address": row["reverse_alias_address"], "reused": bool(row["existed"])}
