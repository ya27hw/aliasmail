from __future__ import annotations

import re
from email.utils import parseaddr

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app import inbox
from app.accounts import PasswordNotSaved, get_account, smtp_config_for
from app.api_common import current_principal, now_utc, open_db, services_of, sl_session
from app.contacts import ensure_person_email, get_contact_state, get_or_create_reverse_alias
from app.html_check import HtmlRefused, check_outgoing_html
from app.imap_client import ImapError
from app.sending import ReverseAddressError, SendRefused, send_email
from app.simplelogin import SimpleLoginError
from app.smtp_sender import SmtpAmbiguous, SmtpNotSent

router = APIRouter()
AMBIGUOUS_DETAIL = "May have been delivered. Check your Sent folder before retrying."


CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f]")


def _parse_entry(text: str) -> tuple[str, str]:
    # A line break here could add a header to the message, so it is refused before anything is stored.
    name, address = parseaddr(text.strip())
    if CONTROL_CHARACTERS.search(text) or not address or "@" not in address:
        raise HTTPException(status_code=422, detail=f"Not an address: {text.strip()}")
    return name.strip(), address.strip().lower()


def _person_ids(conn, entries: list[str]) -> list[int]:
    ids = []
    for text in entries:
        name, address = _parse_entry(text)
        ids.append(ensure_person_email(conn, address=address, display_name=name))
    return ids


def _not_sent_detail(exc: SmtpNotSent) -> str:
    reasons = "; ".join(f"{address}: {reason}" for address, reason in exc.refused.items())
    return f"{exc}. {reasons}" if reasons else str(exc)


class ResolveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sl_alias_id: int
    address: str = Field(min_length=1, max_length=320)


@router.post("/api/recipients/resolve", dependencies=[Depends(current_principal)])
def resolve_recipient(body: ResolveIn, request: Request) -> dict:
    services = services_of(request)
    name, address = _parse_entry(body.address)
    with open_db(services) as conn:
        if conn.execute("SELECT 1 FROM aliases WHERE sl_alias_id = ?", (body.sl_alias_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="Unknown alias. Sync your aliases first.")
        person_email_id = ensure_person_email(conn, address=address, display_name=name)
        with sl_session(conn, services) as sl:
            try:
                get_or_create_reverse_alias(conn, person_email_id=person_email_id, sl_alias_id=body.sl_alias_id,
                                            contact_email=address, display_name=name, sl=sl, now=now_utc())
            except SimpleLoginError as exc:
                raise HTTPException(status_code=502, detail=str(exc))
        state = get_contact_state(conn, person_email_id=person_email_id, sl_alias_id=body.sl_alias_id)
    return {"address": address, "reverse_alias_address": state["reverse_alias_address"],
            "reused": state["reused"]}


class SendIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    sl_alias_id: int
    to: list[str] = Field(default_factory=list)
    cc: list[str] = Field(default_factory=list)
    bcc: list[str] = Field(default_factory=list)
    subject: str = Field(default="", max_length=998)
    body: str = Field(default="", max_length=500_000)
    # Optional. When it is not empty the message goes out as text and HTML. The size and content rules are in html_check.
    body_html: str = Field(
        default="",
        description=(
            "Optional HTML version of the message. When it is not empty the message is sent as multipart/alternative "
            "with body as the plain text part. Refused with 422 if it has a script, iframe, object, embed, form or "
            "base element, an on* event attribute, or a javascript: or vbscript: URL, or if it is over 512 KiB."
        ),
    )


@router.post("/api/send", dependencies=[Depends(current_principal)])
def send_mail(body: SendIn, request: Request) -> dict:
    # First of all, before a recipient is stored or SimpleLogin is called. The size limit is in bytes, which the request
    # model cannot count.
    try:
        check_outgoing_html(body.body_html)
    except HtmlRefused as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    services = services_of(request)
    with open_db(services) as conn:
        if conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0] == 0:
            raise HTTPException(status_code=409, detail="No sending account is set up yet.")
        account = get_account(conn, body.account_id)
        if account is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        to_ids = _person_ids(conn, body.to)
        cc_ids = _person_ids(conn, body.cc)
        bcc_ids = _person_ids(conn, body.bcc)
        try:
            smtp = smtp_config_for(conn, services.box, body.account_id)
        except PasswordNotSaved as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        try:
            with sl_session(conn, services) as sl:
                result = send_email(
                    conn, sl_alias_id=body.sl_alias_id, to_ids=to_ids, cc_ids=cc_ids, bcc_ids=bcc_ids,
                    from_address=account["email"], from_name=account["from_name"], subject=body.subject,
                    body=body.body, now=now_utc(), sl=sl, smtp=smtp, account_id=body.account_id,
                    body_html=body.body_html,
                )
        except SendRefused as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        except ReverseAddressError as exc:
            raise HTTPException(status_code=502, detail=f"No reverse address for {exc.recipient}: {exc}")
        except SmtpNotSent as exc:
            raise HTTPException(status_code=502, detail=_not_sent_detail(exc))
        except SmtpAmbiguous:
            raise HTTPException(status_code=502, detail=AMBIGUOUS_DETAIL)
    return {"send_id": result.send_id, "status": result.status, "recipients": result.recipients,
            "insecure": result.insecure}


@router.get("/api/sends", dependencies=[Depends(current_principal)])
def list_sends(request: Request, limit: int = Query(default=50, ge=1, le=200)) -> list[dict]:
    with open_db(services_of(request)) as conn:
        rows = conn.execute(
            "SELECT s.id, s.created_at, s.sl_alias_id, a.email AS alias_email, s.subject, s.body, s.status, "
            "s.error, s.insecure, s.account_id, s.from_address, s.message_id FROM sends s "
            "LEFT JOIN aliases a ON a.sl_alias_id = s.sl_alias_id ORDER BY s.id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            item["insecure"] = bool(item["insecure"])
            item["recipients"] = [dict(r) for r in conn.execute(
                "SELECT kind, name, email, reverse_alias_address, error FROM send_recipients "
                "WHERE send_id = ? ORDER BY id",
                (item["id"],),
            ).fetchall()]
            out.append(item)
    return out


def _mail_out(row: dict) -> dict:
    item = dict(row)
    item["date"] = item.pop("date_header", "")
    return item


@router.get("/api/inbox", dependencies=[Depends(current_principal)])
def list_mail(request: Request, limit: int = Query(default=50, ge=1, le=200),
              before: int | None = None) -> list[dict]:
    with open_db(services_of(request)) as conn:
        return [_mail_out(row) for row in inbox.list_inbox(conn, limit=limit, before_id=before)]


@router.get("/api/inbox/{message_id}", dependencies=[Depends(current_principal)])
def read_message(message_id: int, request: Request) -> dict:
    with open_db(services_of(request)) as conn:
        try:
            return _mail_out(inbox.get_message(conn, message_id))
        except KeyError:
            raise HTTPException(status_code=404, detail="Unknown message.")


class SeenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seen: bool


@router.patch("/api/inbox/{message_id}", dependencies=[Depends(current_principal)])
def set_message_seen(message_id: int, body: SeenIn, request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        try:
            inbox.set_seen(conn, services.box, message_row_id=message_id, seen=body.seen,
                           client_factory=services.imap_factory)
        except KeyError:
            raise HTTPException(status_code=404, detail="Unknown message.")
        except ImapError as exc:
            raise HTTPException(status_code=502, detail=str(exc))
    return {"id": message_id, "seen": body.seen}


@router.post("/api/inbox/check", dependencies=[Depends(current_principal)])
def check_mail(request: Request) -> list[dict]:
    services = services_of(request)
    results = []
    with open_db(services) as conn:
        accounts = conn.execute("SELECT id, email FROM accounts WHERE imap_enabled = 1 ORDER BY id").fetchall()
        for account in accounts:
            result = inbox.sync_account(conn, services.box, account_id=account["id"], now=now_utc(),
                                        client_factory=services.imap_factory)
            results.append({"account_email": account["email"], "ok": result.error == "",
                            "new_count": result.new_count, "reset": result.reset, "error": result.error})
    return results
