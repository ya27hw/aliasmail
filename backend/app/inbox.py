from __future__ import annotations

import email
import email.policy
import email.utils
import sqlite3
from dataclasses import dataclass
from datetime import datetime

from app.accounts import get_account, imap_config_for
from app.crypto import SecretBox
from app.imap_client import ImapConfig, ImapError, connect

PLAIN_WARNING = "Plain IMAP: the login and the mail travel unencrypted to this host."
MAX_PER_CHECK = 200
BODY_LIMIT = 512 * 1024
NO_PLAIN_TEXT = "(no plain-text part)"
TRUNCATED = "\n\n(truncated)"
SNIPPET_CHARS = 200

_INSERT_MESSAGE = (
    "INSERT INTO inbox_messages (account_id, uidvalidity, uid, message_id, in_reply_to, references_header, "
    "from_name, from_address, to_header, subject, date_header, received_at, body_text) "
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
    "ON CONFLICT (account_id, uidvalidity, uid) DO NOTHING"
)
_UPSERT_STATE = (
    "INSERT INTO imap_state (account_id, uidvalidity, last_uid, last_checked, last_error) "
    "VALUES (?, ?, ?, ?, '') "
    "ON CONFLICT(account_id) DO UPDATE SET uidvalidity = excluded.uidvalidity, "
    "last_uid = excluded.last_uid, last_checked = excluded.last_checked, last_error = ''"
)


@dataclass
class ImapTestResult:
    ok: bool
    detail: str
    warning: str
    total_messages: int


@dataclass
class SyncResult:
    new_count: int
    reset: bool
    error: str


def test_connection(cfg: ImapConfig, *, client_factory=connect) -> ImapTestResult:
    """Connects, logs in, examines INBOX read-only and counts messages. Changes nothing."""
    warning = PLAIN_WARNING if cfg.insecure else ""
    try:
        client = client_factory(cfg)
    except ImapError as exc:
        return ImapTestResult(False, str(exc), warning, 0)
    try:
        total = client.examine_inbox()
    except ImapError as exc:
        return ImapTestResult(False, str(exc), warning, 0)
    finally:
        client.close()
    return ImapTestResult(True, f"Connected. INBOX has {total} messages.", warning, total)


def _text_of(part) -> str:
    try:
        return part.get_content()
    except (LookupError, UnicodeError, ValueError, KeyError):
        return (part.get_payload(decode=True) or b"").decode("utf-8", "replace")


def _cut(text: str) -> str:
    data = text.encode("utf-8")
    if len(data) <= BODY_LIMIT:
        return text
    return data[:BODY_LIMIT].decode("utf-8", "ignore") + TRUNCATED


def _plain_body(msg) -> str:
    for part in msg.walk():
        if part.get_content_type() != "text/plain" or part.get_content_disposition() == "attachment":
            continue
        return _cut(_text_of(part))
    return NO_PLAIN_TEXT


def parse_message(raw: bytes) -> dict:
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    from_name, from_address = email.utils.parseaddr(str(msg.get("From", "")))
    return {
        "message_id": str(msg.get("Message-ID", "")).strip(),
        "in_reply_to": str(msg.get("In-Reply-To", "")).strip(),
        "references_header": str(msg.get("References", "")).strip(),
        "from_name": from_name,
        "from_address": from_address,
        "to_header": str(msg.get("To", "")),
        "subject": str(msg.get("Subject", "")),
        "date_header": str(msg.get("Date", "")),
        "body_text": _plain_body(msg),
    }


def _record_error(conn: sqlite3.Connection, account_id: int, now: datetime, text: str) -> SyncResult:
    """Keeps the cache and last_uid, and stores the server's text as the last error."""
    conn.execute(
        "INSERT INTO imap_state (account_id, last_checked, last_error) VALUES (?, ?, ?) "
        "ON CONFLICT(account_id) DO UPDATE SET last_checked = excluded.last_checked, "
        "last_error = excluded.last_error",
        (account_id, now.isoformat(), text),
    )
    conn.commit()
    return SyncResult(new_count=0, reset=False, error=text)


def _store(conn: sqlite3.Connection, account_id: int, now: datetime, uidvalidity: int, reset: bool,
           last_uid: int, fetched: list) -> SyncResult:
    inserted = 0
    try:
        if reset:
            conn.execute("DELETE FROM inbox_messages WHERE account_id = ?", (account_id,))
        for uid, parsed in fetched:
            cur = conn.execute(_INSERT_MESSAGE, (
                account_id, uidvalidity, uid, parsed["message_id"], parsed["in_reply_to"],
                parsed["references_header"], parsed["from_name"], parsed["from_address"],
                parsed["to_header"], parsed["subject"], parsed["date_header"], now.isoformat(),
                parsed["body_text"],
            ))
            inserted += cur.rowcount
        new_last_uid = max((uid for uid, _ in fetched), default=last_uid)
        conn.execute(_UPSERT_STATE, (account_id, uidvalidity, new_last_uid, now.isoformat()))
        conn.commit()
    except sqlite3.Error:
        conn.rollback()
        raise
    return SyncResult(new_count=inserted, reset=reset, error="")


def sync_account(conn: sqlite3.Connection, box: SecretBox, *, account_id: int, now: datetime,
                 client_factory=connect) -> SyncResult:
    """One check for one account. Reads INBOX with PEEK and stores the newest new messages, 200 at most."""
    account = get_account(conn, account_id)
    if account is None:
        raise KeyError(f"no account {account_id}")
    if not account["imap_enabled"]:
        return SyncResult(new_count=0, reset=False, error="IMAP is off for this account")
    state = conn.execute("SELECT * FROM imap_state WHERE account_id = ?", (account_id,)).fetchone()
    stored_validity = state["uidvalidity"] if state is not None else 0
    try:
        client = client_factory(imap_config_for(conn, box, account_id))
    except ImapError as exc:
        return _record_error(conn, account_id, now, str(exc))
    try:
        uidvalidity = client.select_inbox()
        reset = stored_validity != 0 and stored_validity != uidvalidity
        last_uid = 0 if reset or stored_validity == 0 else state["last_uid"]
        uids = sorted(uid for uid in client.search_uids_from(last_uid + 1) if uid > last_uid)
        fetched = [(uid, parse_message(client.fetch_raw(uid))) for uid in uids[-MAX_PER_CHECK:]]
    except ImapError as exc:
        return _record_error(conn, account_id, now, str(exc))
    finally:
        client.close()
    return _store(conn, account_id, now, uidvalidity, reset, last_uid, fetched)


def set_seen(conn: sqlite3.Connection, box: SecretBox, *, message_row_id: int, seen: bool,
             client_factory=connect) -> None:
    """Writes the Seen flag on the server first. If the server refuses, nothing changes locally."""
    row = conn.execute("SELECT account_id, uidvalidity, uid FROM inbox_messages WHERE id = ?",
                       (message_row_id,)).fetchone()
    if row is None:
        raise KeyError(f"no message {message_row_id}")
    client = client_factory(imap_config_for(conn, box, row["account_id"]))
    try:
        if client.select_inbox() != row["uidvalidity"]:
            raise ImapError("The mailbox changed on the server since this message was stored. "
                            "Check for mail, then try again.")
        client.set_seen(row["uid"], seen)
    finally:
        client.close()
    conn.execute("UPDATE inbox_messages SET seen = ? WHERE id = ?", (1 if seen else 0, message_row_id))
    conn.commit()


def _replying_to(conn: sqlite3.Connection, in_reply_to: str, references: str) -> dict | None:
    candidates = [c for c in [in_reply_to.strip(), *references.split()] if c]
    if not candidates:
        return None
    marks = ", ".join("?" for _ in candidates)
    hit = conn.execute(
        f"SELECT id, subject, created_at, sl_alias_id FROM sends WHERE message_id IN ({marks}) "
        "ORDER BY id DESC LIMIT 1",
        candidates,
    ).fetchone()
    if hit is None:
        return None
    return {"send_id": hit["id"], "subject": hit["subject"], "created_at": hit["created_at"],
            "sl_alias_id": hit["sl_alias_id"]}


def list_inbox(conn: sqlite3.Connection, *, limit: int = 50, before_id: int | None = None) -> list[dict]:
    """Newest first. Each row carries a short snippet, never the full body."""
    where, params = "", []
    if before_id is not None:
        where, params = "WHERE m.id < ?", [before_id]
    rows = conn.execute(
        "SELECT m.id, m.account_id, a.email AS account_email, m.from_name, m.from_address, m.subject, "
        "m.date_header, m.received_at, m.seen, m.in_reply_to, m.references_header, "
        "substr(m.body_text, 1, ?) AS snippet "
        f"FROM inbox_messages m JOIN accounts a ON a.id = m.account_id {where} "
        "ORDER BY m.id DESC LIMIT ?",
        (SNIPPET_CHARS, *params, limit),
    ).fetchall()
    out = []
    for row in rows:
        item = dict(row)
        item["seen"] = bool(item["seen"])
        item["replying_to"] = _replying_to(conn, item.pop("in_reply_to"), item.pop("references_header"))
        out.append(item)
    return out


def get_message(conn: sqlite3.Connection, message_row_id: int) -> dict:
    """The full plain-text body. Reading changes no flag."""
    row = conn.execute(
        "SELECT m.*, a.email AS account_email FROM inbox_messages m JOIN accounts a ON a.id = m.account_id "
        "WHERE m.id = ?",
        (message_row_id,),
    ).fetchone()
    if row is None:
        raise KeyError(f"no message {message_row_id}")
    item = dict(row)
    item["seen"] = bool(item["seen"])
    item["replying_to"] = _replying_to(conn, item.pop("in_reply_to"), item.pop("references_header"))
    return item
