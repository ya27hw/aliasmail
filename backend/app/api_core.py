from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.accounts import get_account
from app.api_common import (
    DEFAULT_SL_BASE_URL,
    current_principal,
    now_utc,
    open_db,
    secret_is_set,
    services_of,
    sl_session,
)
from app.simplelogin import SimpleLoginError, alias_row
from app.store import delete_secret, get_setting, put_secret, save_alias, set_setting

router = APIRouter()
SECRET_NAME = re.compile(r"^(sl_api_key|account_(\d+)_smtp_password|account_(\d+)_imap_password)$")
# The Settings page's document. Its values are small, so a large one is refused.
PREFERENCES_MAX_BYTES = 64 * 1024


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sl_base_url: str | None = None
    default_account_id: int | None = None
    preferences: dict[str, Any] | None = None


class SecretIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    value: str = Field(min_length=1, max_length=4096)


class AliasPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


def _settings_out(conn) -> dict:
    default_row = conn.execute("SELECT id FROM accounts WHERE is_default = 1").fetchone()
    return {
        "sl_base_url": get_setting(conn, "sl_base_url", DEFAULT_SL_BASE_URL),
        "sl_api_key_set": secret_is_set(conn, "sl_api_key"),
        "default_account_id": int(default_row["id"]) if default_row else None,
        "preferences": get_setting(conn, "preferences", {}),
    }


@router.get("/api/settings", dependencies=[Depends(current_principal)])
def read_settings(request: Request) -> dict:
    with open_db(services_of(request)) as conn:
        return _settings_out(conn)


@router.put("/api/settings", dependencies=[Depends(current_principal)])
def write_settings(body: SettingsIn, request: Request) -> dict:
    changes = body.model_dump(exclude_unset=True)
    with open_db(services_of(request)) as conn:
        if "sl_base_url" in changes:
            base = (changes["sl_base_url"] or DEFAULT_SL_BASE_URL).strip().rstrip("/")
            if not base.startswith(("https://", "http://")):
                raise HTTPException(status_code=422, detail="The SimpleLogin address must start with https:// or http://.")
            if base != get_setting(conn, "sl_base_url", DEFAULT_SL_BASE_URL):
                # The saved key belongs to the old address, so the new address must not receive it.
                delete_secret(conn, "sl_api_key")
            set_setting(conn, "sl_base_url", base)
        if "default_account_id" in changes:
            chosen = changes["default_account_id"]
            if chosen is not None and get_account(conn, chosen) is None:
                raise HTTPException(status_code=404, detail="Unknown account.")
            conn.execute("UPDATE accounts SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END", (chosen,))
            conn.commit()
        if "preferences" in changes:
            preferences = changes["preferences"] or {}
            if len(json.dumps(preferences).encode("utf-8")) > PREFERENCES_MAX_BYTES:
                raise HTTPException(status_code=422, detail="The preferences are too large.")
            set_setting(conn, "preferences", preferences)
        return _settings_out(conn)


@router.put("/api/secrets/{name}", status_code=204, dependencies=[Depends(current_principal)])
def write_secret(name: str, body: SecretIn, request: Request) -> Response:
    match = SECRET_NAME.match(name)
    if match is None:
        raise HTTPException(status_code=422, detail="Unknown secret name.")
    account_id = match.group(2) or match.group(3)
    services = services_of(request)
    with open_db(services) as conn:
        if account_id is not None and get_account(conn, int(account_id)) is None:
            raise HTTPException(status_code=404, detail="Unknown account.")
        put_secret(conn, services.box, name, body.value)
    return Response(status_code=204)


@router.post("/api/test/simplelogin", dependencies=[Depends(current_principal)])
def test_simplelogin(request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        if not secret_is_set(conn, "sl_api_key"):
            return {"ok": False, "detail": "No SimpleLogin key is set yet."}
        with sl_session(conn, services) as sl:
            try:
                info = sl.user_info()
            except SimpleLoginError as exc:
                return {"ok": False, "detail": str(exc)}
    return {"ok": True, "detail": f"Connected as {info.get('email') or info.get('name') or 'your account'}."}


@router.post("/api/aliases/sync", dependencies=[Depends(current_principal)])
def sync_aliases(request: Request) -> dict:
    services = services_of(request)
    now = now_utc().isoformat()
    with open_db(services) as conn:
        with sl_session(conn, services) as sl:
            try:
                rows = [alias_row(raw) for raw in sl.list_aliases()]
            except SimpleLoginError as exc:
                raise HTTPException(status_code=502, detail=str(exc))
        for row in rows:
            save_alias(conn, row, now)
        seen = [row["sl_alias_id"] for row in rows]
        if seen:
            marks = ", ".join("?" for _ in seen)
            cur = conn.execute(f"UPDATE aliases SET enabled = 0 WHERE sl_alias_id NOT IN ({marks}) AND enabled = 1",
                               seen)
        else:
            cur = conn.execute("UPDATE aliases SET enabled = 0 WHERE enabled = 1")
        conn.commit()
        return {"synced": len(rows), "disabled": cur.rowcount}


@router.get("/api/aliases", dependencies=[Depends(current_principal)])
def list_aliases(request: Request) -> list[dict]:
    with open_db(services_of(request)) as conn:
        rows = conn.execute("SELECT sl_alias_id, email, enabled, synced_at FROM aliases ORDER BY email").fetchall()
    return [{"sl_alias_id": r["sl_alias_id"], "email": r["email"], "enabled": bool(r["enabled"]),
             "synced_at": r["synced_at"]} for r in rows]


@router.patch("/api/aliases/{alias_id}", dependencies=[Depends(current_principal)])
def patch_alias(alias_id: int, body: AliasPatchIn, request: Request) -> dict:
    services = services_of(request)
    with open_db(services) as conn:
        cur = conn.execute(
            "UPDATE aliases SET enabled = ? WHERE sl_alias_id = ?",
            (1 if body.enabled else 0, alias_id),
        )
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Unknown alias.")
        r = conn.execute(
            "SELECT sl_alias_id, email, enabled, synced_at FROM aliases WHERE sl_alias_id = ?",
            (alias_id,),
        ).fetchone()
        return {
            "sl_alias_id": r["sl_alias_id"],
            "email": r["email"],
            "enabled": bool(r["enabled"]),
            "synced_at": r["synced_at"],
        }
