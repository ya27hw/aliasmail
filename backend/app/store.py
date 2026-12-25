from __future__ import annotations

import json
import sqlite3

from app.crypto import SecretBox


def get_setting(conn: sqlite3.Connection, key: str, default=None):
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return json.loads(row["value"]) if row else default


def set_setting(conn: sqlite3.Connection, key: str, value) -> None:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, json.dumps(value)),
    )
    conn.commit()


def put_secret(conn: sqlite3.Connection, box: SecretBox, key: str, plaintext: str) -> None:
    conn.execute(
        "INSERT INTO secrets (key, sealed) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET sealed = excluded.sealed",
        (key, box.seal(plaintext)),
    )
    conn.commit()


def get_secret(conn: sqlite3.Connection, box: SecretBox, key: str) -> str | None:
    row = conn.execute("SELECT sealed FROM secrets WHERE key = ?", (key,)).fetchone()
    return box.unseal(row["sealed"]) if row else None


def delete_secret(conn: sqlite3.Connection, key: str) -> None:
    conn.execute("DELETE FROM secrets WHERE key = ?", (key,))
    conn.commit()


def save_alias(conn: sqlite3.Connection, row: dict, synced_at: str) -> None:
    """Stores one alias. Re-syncing updates its address and enabled flag."""
    conn.execute(
        "INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(sl_alias_id) DO UPDATE SET email = excluded.email, "
        "enabled = excluded.enabled, synced_at = excluded.synced_at",
        (row["sl_alias_id"], row["email"], row["enabled"], synced_at),
    )
    conn.commit()
