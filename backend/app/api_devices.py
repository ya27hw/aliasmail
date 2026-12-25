from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api_common import current_principal, now_utc, open_db, require_admin, services_of, token_hash

router = APIRouter()


class PairIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=200)


@router.post("/api/devices/pair", status_code=201, dependencies=[Depends(require_admin)])
def pair_device(body: PairIn, request: Request) -> dict:
    name = body.name.strip()
    if not 1 <= len(name) <= 60:
        raise HTTPException(status_code=422, detail="The device name must be 1 to 60 characters.")
    token = secrets.token_urlsafe(32)
    with open_db(services_of(request)) as conn:
        cur = conn.execute(
            "INSERT INTO devices (name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, '')",
            (name, token_hash(token), now_utc().isoformat()),
        )
        conn.commit()
        device_id = int(cur.lastrowid)
    return {"id": device_id, "name": name, "token": token}


@router.get("/api/devices", dependencies=[Depends(current_principal)])
def list_devices(request: Request) -> list[dict]:
    with open_db(services_of(request)) as conn:
        rows = conn.execute("SELECT id, name, created_at, last_seen_at FROM devices ORDER BY id").fetchall()
    return [dict(row) for row in rows]


@router.delete("/api/devices/{device_id}", status_code=204, dependencies=[Depends(current_principal)])
def revoke_device(device_id: int, request: Request) -> Response:
    with open_db(services_of(request)) as conn:
        cur = conn.execute("DELETE FROM devices WHERE id = ?", (device_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Unknown device.")
    return Response(status_code=204)
