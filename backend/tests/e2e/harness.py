"""End-to-end harness for the Playwright tests (plan section 12a).

It runs the real app on 127.0.0.1:8041 with three stand-ins:
- a fake SimpleLogin and a control API on 127.0.0.1:8031,
- an SMTP sink on 127.0.0.1:8026 and on [::1]:8027 (the second counts as remote, so it is plain SMTP to a remote host),
- an in-memory IMAP mailbox that the app reaches through its client factory.

No real mail is sent or read. Playwright starts this through frontend/playwright.config.ts.
"""

from __future__ import annotations

import hashlib
import sys
import tempfile
import threading
from email.utils import parseaddr
from pathlib import Path

import uvicorn
from aiosmtpd.controller import Controller
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

BACKEND = Path(__file__).resolve().parents[2]
FRONTEND_DIST = BACKEND.parent / "frontend" / "dist"
sys.path.insert(0, str(BACKEND))

from app.config import Settings  # noqa: E402
from app.db import connect  # noqa: E402
from app.main import create_app  # noqa: E402
from app.store import set_setting  # noqa: E402
from tests.fakes import FakeIMAP, Sink  # noqa: E402
from tests.test_inbox import raw_message  # noqa: E402

ADMIN_TOKEN = "e2e-admin-token-0123456789abcdef0123456789"
MASTER_KEY = "e2e-master-key"
APP_PORT = 8041
SL_PORT = 8031
SL_BASE = f"http://127.0.0.1:{SL_PORT}"
ALIASES = [
    {"id": 7, "email": "work@sl.example", "enabled": True},
    {"id": 8, "email": "personal@sl.example", "enabled": True},
]


def reverse_for(alias_id: int, contact: str) -> str:
    digest = hashlib.sha1(f"{alias_id}:{contact}".encode("utf-8")).hexdigest()[:6]
    return f"rev-{alias_id}-{digest}@sl.example"


class World:
    """Everything the fakes hold. reset() puts the database and the fakes back to a clean start."""

    def __init__(self) -> None:
        self.data_dir = Path(tempfile.mkdtemp(prefix="scm-e2e-"))
        self.sink = Sink()
        self.contacts: dict[tuple[int, str], dict] = {}
        self.contact_seq = 100
        self.imap = FakeIMAP()
        self.reset()

    def reset(self) -> None:
        for name in ("app.db", "app.db-wal", "app.db-shm"):
            (self.data_dir / name).unlink(missing_ok=True)
        conn = connect(self.data_dir / "app.db")
        set_setting(conn, "sl_base_url", SL_BASE)
        conn.close()
        self.sink.envelopes.clear()
        self.sink.refuse = set()
        self.contacts.clear()
        self.imap = FakeIMAP(
            {
                1: raw_message(
                    subject="Hello from Ana",
                    body="Are you free on Monday?",
                    from_="Ana <ana@example.org>",
                    message_id="<ana-1@example.org>",
                ),
                2: raw_message(
                    subject="Lunch on Friday?",
                    body="Noon at the usual place.",
                    from_="Ben <ben@example.org>",
                    message_id="<ben-2@example.org>",
                ),
            }
        )


world = World()

sim = FastAPI(title="fake SimpleLogin and control API")


@sim.get("/api/user_info")
def user_info() -> dict:
    return {"name": "Owner", "email": "owner@sl.example"}


@sim.get("/api/v2/aliases")
def aliases(page_id: int = 0) -> dict:
    return {"aliases": ALIASES if page_id == 0 else []}


@sim.get("/api/aliases/{alias_id}/contacts")
def contacts(alias_id: int, page_id: int = 0) -> dict:
    listed = [record for (alias, _), record in world.contacts.items() if alias == alias_id]
    return {"contacts": listed if page_id == 0 else []}


@sim.post("/api/aliases/{alias_id}/contacts", response_model=None)
async def create_contact(alias_id: int, request: Request):
    body = await request.json()
    _, email = parseaddr(str(body.get("contact", "")))
    email = email.lower()
    if email == "blocked@x.com":
        return JSONResponse({"error": "contact blocked by the owner"}, status_code=403)
    existing = world.contacts.get((alias_id, email))
    if existing:
        return {"id": existing["id"], "reverse_alias_address": existing["reverse_alias_address"], "existed": True}
    world.contact_seq += 1
    record = {"id": world.contact_seq, "email": email, "reverse_alias_address": reverse_for(alias_id, email)}
    world.contacts[(alias_id, email)] = record
    return {"id": record["id"], "reverse_alias_address": record["reverse_alias_address"], "existed": False}


@sim.get("/__control/sink")
def control_sink() -> list[dict]:
    return [
        {"mail_from": e["mail_from"], "rcpt_tos": e["rcpt_tos"], "content": e["content"].decode("utf-8", "replace")}
        for e in world.sink.envelopes
    ]


@sim.post("/__control/reset")
def control_reset() -> dict:
    world.reset()
    return {"ok": True}


@sim.get("/__control/imap")
def control_imap() -> dict:
    return {"log": world.imap.log, "seen": sorted(world.imap.seen), "uids": sorted(world.imap.messages)}


@sim.post("/__control/imap/reply")
async def control_reply(request: Request) -> dict:
    body = await request.json()
    uid = max(world.imap.messages, default=0) + 1
    world.imap.messages[uid] = raw_message(
        subject=str(body["subject"]),
        body=str(body.get("body", "Thanks!")),
        from_="Ana <ana@example.org>",
        in_reply_to=str(body["in_reply_to"]),
    )
    return {"uid": uid}


settings = Settings(data_dir=world.data_dir, master_key=MASTER_KEY, admin_token=ADMIN_TOKEN, web_dir=FRONTEND_DIST)
app = create_app(settings, imap_factory=lambda cfg: world.imap)

sink_local = Controller(world.sink, hostname="127.0.0.1", port=8026)
sink_plain = Controller(world.sink, hostname="::1", port=8027)


def serve(application: FastAPI, port: int) -> None:
    uvicorn.Server(uvicorn.Config(application, host="127.0.0.1", port=port, log_level="warning")).run()


if __name__ == "__main__":
    sink_local.start()
    sink_plain.start()
    for application, port in ((sim, SL_PORT), (app, APP_PORT)):
        threading.Thread(target=serve, args=(application, port), daemon=True).start()
    threading.Event().wait()
