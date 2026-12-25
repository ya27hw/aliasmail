from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from datetime import datetime

from app.contacts import get_or_create_reverse_alias
from app.html_check import HtmlRefused, check_outgoing_html
from app.simplelogin import SimpleLoginClient, SimpleLoginError
from app.smtp_sender import (
    SmtpAmbiguous,
    SmtpConfig,
    SmtpNotSent,
    build_message,
    send as smtp_send,
)


class SendRefused(Exception):
    """Stopped before anything reached SimpleLogin or the SMTP server."""


class ReverseAddressError(SimpleLoginError):
    """One recipient's reverse address could not be created, so nothing was sent. Subclasses SimpleLoginError."""

    def __init__(self, recipient: str, cause: SimpleLoginError) -> None:
        super().__init__(cause.status, cause.message)
        self.recipient = recipient


@dataclass
class SendResult:
    send_id: int
    status: str
    recipients: list = field(default_factory=list)
    insecure: bool = False


def _plan(conn: sqlite3.Connection, to_ids, cc_ids, bcc_ids) -> list[dict]:
    """One entry per person email. To beats Cc, and Cc beats Bcc, when a person is listed twice."""
    seen: set[int] = set()
    plan: list[dict] = []
    for kind, ids in (("to", to_ids), ("cc", cc_ids), ("bcc", bcc_ids)):
        for person_email_id in ids:
            if person_email_id in seen:
                continue
            seen.add(person_email_id)
            row = conn.execute(
                "SELECT pe.id, pe.email, p.name FROM person_emails pe "
                "JOIN people p ON p.id = pe.person_id WHERE pe.id = ?",
                (person_email_id,),
            ).fetchone()
            if row is None:
                raise SendRefused("recipient not found")
            plan.append({"kind": kind, "person_email_id": row["id"], "email": row["email"],
                         "name": row["name"], "reverse": "", "error": ""})
    if not plan:
        raise SendRefused("add at least one recipient")
    return plan


def _log(conn: sqlite3.Connection, now: datetime, sl_alias_id: int, subject: str, body: str,
         status: str, insecure: bool, error: str = "", *, account_id: int | None = None,
         from_address: str = "", message_id: str = "") -> int:
    cur = conn.execute(
        "INSERT INTO sends (created_at, sl_alias_id, subject, body, status, error, insecure, "
        "account_id, from_address, message_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (now.isoformat(), sl_alias_id, subject, body, status, error, int(insecure),
         account_id, from_address, message_id),
    )
    conn.commit()
    return int(cur.lastrowid)


def _save_recipients(conn: sqlite3.Connection, send_id: int, plan: list[dict]) -> None:
    conn.executemany(
        "INSERT INTO send_recipients (send_id, kind, name, email, reverse_alias_address, error) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        [(send_id, r["kind"], r["name"], r["email"], r["reverse"], r["error"]) for r in plan],
    )
    conn.commit()


def _set_status(conn: sqlite3.Connection, send_id: int, status: str, error: str = "") -> None:
    conn.execute("UPDATE sends SET status = ?, error = ? WHERE id = ?", (status, error, send_id))
    conn.commit()


def _mark_refused(conn: sqlite3.Connection, send_id: int, refused: dict) -> None:
    for address, reason in refused.items():
        conn.execute(
            "UPDATE send_recipients SET error = ? WHERE send_id = ? AND reverse_alias_address = ?",
            (reason, send_id, address),
        )
    conn.commit()


def _result(conn: sqlite3.Connection, send_id: int, status: str, insecure: bool) -> SendResult:
    rows = conn.execute(
        "SELECT kind, name, email, reverse_alias_address, error FROM send_recipients "
        "WHERE send_id = ? ORDER BY id",
        (send_id,),
    ).fetchall()
    return SendResult(send_id, status, [dict(r) for r in rows], insecure)


def send_email(
    conn: sqlite3.Connection,
    *,
    sl_alias_id: int,
    to_ids=(),
    cc_ids=(),
    bcc_ids=(),
    from_address: str,
    subject: str,
    body: str,
    now: datetime,
    sl: SimpleLoginClient,
    smtp: SmtpConfig,
    from_name: str = "",
    account_id: int | None = None,
    body_html: str = "",
) -> SendResult:
    # Checked before anything else, so a refused message costs no SimpleLogin call and leaves no row behind.
    try:
        check_outgoing_html(body_html)
    except HtmlRefused as exc:
        raise SendRefused(str(exc)) from exc
    if conn.execute("SELECT 1 FROM aliases WHERE sl_alias_id = ?", (sl_alias_id,)).fetchone() is None:
        raise SendRefused("alias is not synced yet; sync aliases first")
    insecure = smtp.insecure
    plan = _plan(conn, to_ids, cc_ids, bcc_ids)
    # Every recipient needs a reverse address before anything leaves. One failure stops the whole send.
    for r in plan:
        try:
            r["reverse"] = get_or_create_reverse_alias(
                conn, person_email_id=r["person_email_id"], sl_alias_id=sl_alias_id,
                contact_email=r["email"], display_name=r["name"], sl=sl, now=now,
            )
        except SimpleLoginError as exc:
            r["error"] = str(exc)
            send_id = _log(conn, now, sl_alias_id, subject, body, "failed", insecure,
                           f"No reverse address for {r['name']}: {exc}",
                           account_id=account_id, from_address=from_address)
            _save_recipients(conn, send_id, plan)
            raise ReverseAddressError(r["email"], exc) from exc
    msg = build_message(
        from_addr=from_address, from_name=from_name, subject=subject, body=body, body_html=body_html,
        to=[(r["name"], r["reverse"]) for r in plan if r["kind"] == "to"],
        cc=[(r["name"], r["reverse"]) for r in plan if r["kind"] == "cc"],
    )
    envelope = [r["reverse"] for r in plan]
    message_id = str(msg["Message-ID"])
    send_id = _log(conn, now, sl_alias_id, subject, body, "sending", insecure,
                   account_id=account_id, from_address=from_address, message_id=message_id)
    _save_recipients(conn, send_id, plan)
    try:
        refused = smtp_send(smtp, msg, from_address, envelope)
    except SmtpNotSent as exc:
        _mark_refused(conn, send_id, exc.refused)
        _set_status(conn, send_id, "failed", str(exc))
        raise
    except SmtpAmbiguous as exc:
        _set_status(conn, send_id, "unknown", str(exc))
        raise
    if refused:
        _mark_refused(conn, send_id, refused)
        _set_status(conn, send_id, "partial", f"{len(refused)} of {len(envelope)} recipients refused")
        return _result(conn, send_id, "partial", insecure)
    _set_status(conn, send_id, "sent")
    return _result(conn, send_id, "sent", insecure)
