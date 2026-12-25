from __future__ import annotations

import socket

from aiosmtpd.controller import Controller

from app.imap_client import ImapError
from app.simplelogin import ContactResult, SimpleLoginError


class Sink:
    """Records every message the local SMTP test server receives. Addresses in refuse get a 550."""

    def __init__(self) -> None:
        self.envelopes: list[dict] = []
        self.port = 0
        self.refuse: set[str] = set()

    async def handle_RCPT(self, server, session, envelope, address, rcpt_options):
        if address in self.refuse:
            return "550 5.1.1 no such user here"
        envelope.rcpt_tos.append(address)
        return "250 OK"

    async def handle_DATA(self, server, session, envelope):
        self.envelopes.append({
            "mail_from": envelope.mail_from,
            "rcpt_tos": list(envelope.rcpt_tos),
            "content": envelope.content,
        })
        return "250 OK"


class FakeSL:
    """Stands in for SimpleLoginClient.ensure_contact in service tests.

    fail makes every call return 403. fail_for does the same for the listed contact emails.
    reverse_for gives a contact its own reverse address. Everyone else gets re@sl.example.
    """

    def __init__(self, fail: bool = False, fail_for=(), reverse_for: dict | None = None,
                 existed: bool = False, aliases: list | None = None) -> None:
        self.calls = 0
        self.fail = fail
        self.fail_for = set(fail_for)
        self.reverse_for = reverse_for or {}
        self.existed = existed
        self.aliases = list(aliases or [])

    def ensure_contact(self, alias_id: int, contact_email: str, display_name: str = "") -> ContactResult:
        self.calls += 1
        if self.fail or contact_email in self.fail_for:
            raise SimpleLoginError(403, "contact blocked")
        return ContactResult(
            contact_id=55,
            reverse_alias_address=self.reverse_for.get(contact_email, "re@sl.example"),
            existed=self.existed,
        )

    def list_aliases(self) -> list[dict]:
        return list(self.aliases)

    def user_info(self) -> dict:
        return {"name": "Owner", "email": "owner@sl.example"}


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_sink() -> tuple[Sink, Controller]:
    sink = Sink()
    sink.port = free_port()
    ctrl = Controller(sink, hostname="127.0.0.1", port=sink.port)
    ctrl.start()
    return sink, ctrl


class FakeIMAP:
    """An in-memory INBOX that answers the calls ImapClient makes and logs each IMAP command.

    Like a real server, UID n:* returns the highest UID even when that is below n, and STORE is
    refused on a mailbox opened read-only. A command outside the K13 allowlist fails the test.
    """

    ALLOWED = {"EXAMINE", "SELECT", "UID SEARCH", "UID FETCH", "UID STORE", "LOGOUT"}

    def __init__(self, messages=None, uidvalidity=1, fail_on=()) -> None:
        self.messages = dict(messages or {})  # uid -> raw RFC 822 bytes
        self.uidvalidity = uidvalidity
        self.seen: set[int] = set()
        self.fail_on = set(fail_on)  # command names the server refuses
        self.log: list[str] = []
        self.read_only = True

    def _send(self, name: str, args: str = "") -> None:
        if name not in self.ALLOWED or (name in ("EXAMINE", "SELECT") and args != "INBOX"):
            raise AssertionError(f"IMAP command not allowed: {name} {args}")
        self.log.append(f"{name} {args}".strip())
        if name in self.fail_on:
            raise ImapError(f"server refused {name}")

    def examine_inbox(self) -> int:
        self.read_only = True
        self._send("EXAMINE", "INBOX")
        return len(self.messages)

    def select_inbox(self) -> int:
        self.read_only = False
        self._send("SELECT", "INBOX")
        return self.uidvalidity

    def search_uids_from(self, first_uid: int) -> list[int]:
        self._send("UID SEARCH", f"UID {first_uid}:*")
        if not self.messages:
            return []
        hits = sorted(uid for uid in self.messages if uid >= first_uid)
        return hits or [max(self.messages)]  # the quirk: UID n:* always includes the highest UID

    def fetch_raw(self, uid: int) -> bytes:
        self._send("UID FETCH", f"{uid} (BODY.PEEK[])")
        return self.messages[uid]

    def set_seen(self, uid: int, seen: bool) -> None:
        self._send("UID STORE", f"{uid} {'+' if seen else '-'}FLAGS (\\Seen)")
        if self.read_only:
            raise ImapError("STORE refused: the mailbox was opened read-only")
        if seen:
            self.seen.add(uid)
        else:
            self.seen.discard(uid)

    def close(self) -> None:
        self._send("LOGOUT")
