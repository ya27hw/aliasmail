from __future__ import annotations

import hashlib
import hmac
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from fastapi import Depends, Header, HTTPException, Request, status

from app.config import Settings
from app.crypto import SecretBox
from app.db import connect
from app.imap_client import ImapConfig
from app.store import get_secret, get_setting

DEFAULT_SL_BASE_URL = "https://app.simplelogin.io"
TOUCH_INTERVAL = timedelta(minutes=1)


@dataclass
class Services:
    settings: Settings
    box: SecretBox
    imap_factory: Callable[[ImapConfig], Any]
    sl_factory: Callable[[str, str], Any]


@dataclass(frozen=True)
class Principal:
    kind: str  # "admin" or "device"
    device_id: int | None = None


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def services_of(request: Request) -> Services:
    return request.app.state.services


@contextmanager
def open_db(services: Services) -> Iterator[sqlite3.Connection]:
    """One connection per use, opened and closed in the thread that uses it."""
    conn = connect(services.settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


def secret_is_set(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute("SELECT 1 FROM secrets WHERE key = ?", (name,)).fetchone() is not None


def _touch_device(conn: sqlite3.Connection, device_id: int, last_seen_at: str) -> None:
    now = now_utc()
    if last_seen_at and now - datetime.fromisoformat(last_seen_at) < TOUCH_INTERVAL:
        return
    conn.execute("UPDATE devices SET last_seen_at = ? WHERE id = ?", (now.isoformat(), device_id))
    conn.commit()


def current_principal(request: Request, authorization: str | None = Header(default=None)) -> Principal:
    services = services_of(request)
    if not services.settings.admin_token:
        return Principal("admin")
    header = authorization or ""
    value = header[len("Bearer "):] if header.startswith("Bearer ") else ""
    if value and hmac.compare_digest(value.encode("utf-8"), services.settings.admin_token.encode("utf-8")):
        return Principal("admin")
    if value:
        with open_db(services) as conn:
            row = conn.execute("SELECT id, last_seen_at FROM devices WHERE token_hash = ?",
                               (token_hash(value),)).fetchone()
            if row is not None:
                _touch_device(conn, int(row["id"]), row["last_seen_at"])
                return Principal("device", int(row["id"]))
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="unauthorized")


def require_admin(principal: Principal = Depends(current_principal)) -> Principal:
    if principal.kind != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the admin token can do this.")
    return principal


@contextmanager
def sl_session(conn: sqlite3.Connection, services: Services) -> Iterator[Any]:
    """A SimpleLogin client for one request. The key must be set, and the client is closed afterwards."""
    if not secret_is_set(conn, "sl_api_key"):
        raise HTTPException(status_code=409, detail="Set your SimpleLogin key first.")
    key = get_secret(conn, services.box, "sl_api_key") or ""
    client = services.sl_factory(get_setting(conn, "sl_base_url", DEFAULT_SL_BASE_URL), key)
    try:
        yield client
    finally:
        close = getattr(client, "close", None)
        if close is not None:
            close()
