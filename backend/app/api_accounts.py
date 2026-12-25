from __future__ import annotations

import re
import sqlite3
from email.utils import parseaddr
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app import inbox
from app.accounts import (
    CONNECTION_FIELDS,
    PasswordNotSaved,
    clear_passwords,
    delete_account,
    get_account,
    imap_config_for,
    list_accounts,
    save_account,
    smtp_config_for,
)
from app.api_common import current_principal, now_utc, open_db, services_of
from app.smtp_sender import PLAIN_SMTP_WARNING, check_connection
from app.store import get_setting, set_setting

router = APIRouter()


class SmtpIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(ge=1, le=65535)
    tls: Literal["starttls", "ssl", "none"]
    username: str = Field(default="", max_length=255)


class ImapIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = False
    host: str = Field(default="", max_length=255)
    port: int = Field(default=993, ge=1, le=65535)
    security: Literal["ssl", "starttls", "none"] = "ssl"
    login: Literal["same", "own"] = "same"
    username: str = Field(default="", max_length=255)


class AccountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=255)
    from_name: str = Field(default="", max_length=120)
    smtp: SmtpIn
    imap: ImapIn = Field(default_factory=ImapIn)


class AccountPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str | None = Field(default=None, min_length=3, max_length=255)
    from_name: str | None = Field(default=None, max_length=120)
    smtp: SmtpIn | None = None
    imap: ImapIn | None = None
    is_default: bool | None = None


CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f]")


def _address(text: str) -> str:
    _, address = parseaddr(text.strip())
    if CONTROL_CHARACTERS.search(text) or not address or "@" not in address:
        raise HTTPException(status_code=422, detail=f"Not an address: {text.strip()}")
    return address.strip()


def _data(email: str, from_name: str, smtp: SmtpIn, imap: ImapIn) -> dict:
    if CONTROL_CHARACTERS.search(from_name):
        raise HTTPException(status_code=422, detail="The name may not contain line breaks.")
    return {
        "email": email,
        "from_name": from_name,
        "smtp_host": smtp.host,
        "smtp_port": smtp.port,
        "smtp_tls": smtp.tls,
        "smtp_username": smtp.username,
        "imap_enabled": int(imap.enabled),
        "imap_host": imap.host,
        "imap_port": imap.port,
        "imap_security": imap.security,
        "imap_login": imap.login,
        "imap_username": imap.username,
    }


def _shape(conn: sqlite3.Connection, row: dict) -> dict:
    """The account as the API returns it. Passwords appear only as set or not set."""
    account_id = int(row["id"])
    state = conn.execute("SELECT last_checked, last_error FROM imap_state WHERE account_id = ?",
                         (account_id,)).fetchone()
    return {
        "id": account_id,
        "email": row["email"],
        "from_name": row["from_name"],
        "is_default": bool(row["is_default"]),
        "smtp": {"host": row["smtp_host"], "port": row["smtp_port"], "tls": row["smtp_tls"],
                 "username": row["smtp_username"]},
        "imap": {"enabled": bool(row["imap_enabled"]), "host": row["imap_host"], "port": row["imap_port"],
                 "security": row["imap_security"], "login": row["imap_login"], "username": row["imap_username"]},
        "smtp_password_set": bool(row["smtp_password_set"]),
        "imap_password_set": bool(row["imap_password_set"]),
        "last_test": get_setting(conn, f"account_{account_id}_last_test", None),
        "imap_last_checked": state["last_checked"] if state else "",
        "imap_last_error": state["last_error"] if state else "",
    }


def _save(conn: sqlite3.Connection, services, data: dict, *, account_id: int | None = None,
          is_default: bool = False) -> int:
    try:
        return save_account(conn, services.box, data, account_id=account_id, is_default=is_default)
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="Another account already uses that address.")


def _remember(conn: sqlite3.Connection, account_id: int, kind: str, ok: bool, detail: str) -> None:
    set_setting(conn, f"account_{account_id}_last_test",
                {"kind": kind, "ok": ok, "detail": detail, "at": now_utc().isoformat()})


@router.get("/api/accounts", dependencies=[Depends(current_principal)])
def route_list_accounts(request: Request) -> list[dict]:
    with open_db(services_of(request)) as conn:
        return [_shape(conn, row) for row in list_accounts(conn)]


@router.post("/api/accounts", status_code=201, dependencies=[Depends(current_principal)])
def route_create_account(body: AccountIn, request: Request) -> dict:
    services = services_of(request)
    data = _data(_address(body.email), body.from_name, body.smtp, body.imap)
    with open_db(services) as conn:
        account_id = _save(conn, services, data)
        return _shape(conn, get_account(conn, account_id))


@router.patch("/api/accounts/{account_id}", dependencies=[Depends(current_principal)])
def route_update_account(account_id: int, body: AccountPatch, request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        current = get_account(conn, account_id)
        if current is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        smtp = body.smtp or SmtpIn(host=current["smtp_host"], port=current["smtp_port"], tls=current["smtp_tls"],
                                   username=current["smtp_username"])
        imap = body.imap or ImapIn(enabled=current["imap_enabled"], host=current["imap_host"],
                                   port=current["imap_port"], security=current["imap_security"],
                                   login=current["imap_login"], username=current["imap_username"])
        email = _address(body.email) if body.email is not None else current["email"]
        from_name = body.from_name if body.from_name is not None else current["from_name"]
        data = _data(email, from_name, smtp, imap)
        # A saved password goes to the host and login it was saved for, so a new host or login clears it.
        moved = any(current[name] != data[name] for name in CONNECTION_FIELDS)
        _save(conn, services, data, account_id=account_id, is_default=bool(body.is_default))
        if moved:
            clear_passwords(conn, account_id)
        return _shape(conn, get_account(conn, account_id))


@router.delete("/api/accounts/{account_id}", status_code=204, dependencies=[Depends(current_principal)])
def route_delete_account(account_id: int, request: Request) -> Response:
    with open_db(services_of(request)) as conn:
        if get_account(conn, account_id) is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        delete_account(conn, account_id)
        conn.execute("DELETE FROM settings WHERE key = ?", (f"account_{account_id}_last_test",))
        conn.commit()
    return Response(status_code=204)


@router.post("/api/accounts/{account_id}/test/smtp", dependencies=[Depends(current_principal)])
def route_test_smtp(account_id: int, request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        if get_account(conn, account_id) is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        try:
            cfg = smtp_config_for(conn, services.box, account_id)
        except PasswordNotSaved as exc:
            _remember(conn, account_id, "smtp", False, str(exc))
            return {"ok": False, "detail": str(exc), "warning": ""}
    ok, detail = check_connection(cfg)
    with open_db(services) as conn:
        _remember(conn, account_id, "smtp", ok, detail)
    return {"ok": ok, "detail": detail, "warning": PLAIN_SMTP_WARNING if cfg.insecure else ""}


@router.post("/api/accounts/{account_id}/test/imap", dependencies=[Depends(current_principal)])
def route_test_imap(account_id: int, request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        if get_account(conn, account_id) is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        cfg = imap_config_for(conn, services.box, account_id)
    result = inbox.test_connection(cfg, client_factory=services.imap_factory)
    with open_db(services) as conn:
        _remember(conn, account_id, "imap", result.ok, result.detail)
    return {"ok": result.ok, "detail": result.detail, "warning": result.warning,
            "total_messages": result.total_messages}
