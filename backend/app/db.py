from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS secrets (
    key    TEXT PRIMARY KEY,
    sealed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    from_name     TEXT NOT NULL DEFAULT '',
    is_default    INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    smtp_host     TEXT NOT NULL,
    smtp_port     INTEGER NOT NULL,
    smtp_tls      TEXT NOT NULL CHECK (smtp_tls IN ('starttls', 'ssl', 'none')),
    smtp_username TEXT NOT NULL DEFAULT '',
    imap_enabled  INTEGER NOT NULL DEFAULT 0 CHECK (imap_enabled IN (0, 1)),
    imap_host     TEXT NOT NULL DEFAULT '',
    imap_port     INTEGER NOT NULL DEFAULT 993,
    imap_security TEXT NOT NULL DEFAULT 'ssl' CHECK (imap_security IN ('ssl', 'starttls', 'none')),
    imap_login    TEXT NOT NULL DEFAULT 'same' CHECK (imap_login IN ('same', 'own')),
    imap_username TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS imap_state (
    account_id   INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    uidvalidity  INTEGER NOT NULL DEFAULT 0,
    last_uid     INTEGER NOT NULL DEFAULT 0,
    last_checked TEXT NOT NULL DEFAULT '',
    last_error   TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS inbox_messages (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    uidvalidity       INTEGER NOT NULL,
    uid               INTEGER NOT NULL,
    message_id        TEXT NOT NULL DEFAULT '',
    in_reply_to       TEXT NOT NULL DEFAULT '',
    references_header TEXT NOT NULL DEFAULT '',
    from_name         TEXT NOT NULL DEFAULT '',
    from_address      TEXT NOT NULL DEFAULT '',
    to_header         TEXT NOT NULL DEFAULT '',
    subject           TEXT NOT NULL DEFAULT '',
    date_header       TEXT NOT NULL DEFAULT '',
    received_at       TEXT NOT NULL,
    body_text         TEXT NOT NULL DEFAULT '',
    seen              INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1)),
    UNIQUE (account_id, uidvalidity, uid)
);
CREATE TABLE IF NOT EXISTS devices (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS aliases (
    sl_alias_id INTEGER PRIMARY KEY,
    email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    enabled     INTEGER NOT NULL DEFAULT 1,
    synced_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS people (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS person_emails (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    email     TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS contact_links (
    person_email_id       INTEGER NOT NULL REFERENCES person_emails(id) ON DELETE CASCADE,
    sl_alias_id           INTEGER NOT NULL REFERENCES aliases(sl_alias_id) ON DELETE CASCADE,
    sl_contact_id         INTEGER NOT NULL,
    reverse_alias_address TEXT NOT NULL,
    existed               INTEGER NOT NULL DEFAULT 0 CHECK (existed IN (0, 1)),
    synced_at             TEXT NOT NULL,
    PRIMARY KEY (person_email_id, sl_alias_id)
);
CREATE TABLE IF NOT EXISTS sends (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at   TEXT NOT NULL,
    sl_alias_id  INTEGER NOT NULL REFERENCES aliases(sl_alias_id),
    subject      TEXT NOT NULL DEFAULT '',
    body         TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'partial', 'unknown', 'failed')),
    error        TEXT NOT NULL DEFAULT '',
    insecure     INTEGER NOT NULL DEFAULT 0 CHECK (insecure IN (0, 1)),
    account_id   INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    from_address TEXT NOT NULL DEFAULT '',
    message_id   TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS send_recipients (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    send_id               INTEGER NOT NULL REFERENCES sends(id) ON DELETE CASCADE,
    kind                  TEXT NOT NULL CHECK (kind IN ('to', 'cc', 'bcc')),
    name                  TEXT NOT NULL DEFAULT '',
    email                 TEXT NOT NULL DEFAULT '',
    reverse_alias_address TEXT NOT NULL DEFAULT '',
    error                 TEXT NOT NULL DEFAULT ''
);
"""


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        # Created owner-only: the file holds sealed secrets and cached mail (plan risk 20).
        path.touch(mode=0o600)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn
