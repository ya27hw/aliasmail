from __future__ import annotations

import imaplib
import ssl
from dataclasses import dataclass

from app.smtp_sender import LOCAL_HOSTS

TIMEOUT_SECONDS = 20
IMAP_ERROR = imaplib.IMAP4.error  # captured at import, so a test can swap imaplib.IMAP4 safely


class ImapError(Exception):
    """A step failed. The text is the server's own, and never holds a password or a message body."""


@dataclass(frozen=True)
class ImapConfig:
    host: str
    port: int
    security: str  # ssl | starttls | none
    username: str
    password: str

    def __post_init__(self) -> None:
        if self.security not in ("ssl", "starttls", "none"):
            raise ValueError("security must be ssl, starttls or none")

    @property
    def insecure(self) -> bool:
        """True when the login and the mail would travel without TLS to a remote host."""
        return self.security == "none" and self.host not in LOCAL_HOSTS


def _server_text(data) -> str:
    parts = []
    for item in data or []:
        if isinstance(item, tuple):
            item = item[0]
        if isinstance(item, bytes):
            parts.append(item.decode("utf-8", "replace"))
    return " ".join(parts).strip() or "no reply"


class ImapClient:
    """One logged-in imaplib connection, limited to the K13 allowlist.

    Never sent: EXPUNGE, MOVE, COPY, APPEND, CREATE, DELETE, RENAME, a Deleted flag, or any folder but INBOX.
    """

    def __init__(self, conn) -> None:
        self._conn = conn

    def _call(self, what: str, func, *args, **kwargs):
        """Runs one imaplib call. Its failures and any NO or BAD reply become ImapError."""
        try:
            typ, data = func(*args, **kwargs)
        except (IMAP_ERROR, OSError) as exc:
            raise ImapError(f"{what} failed: {exc}") from exc
        if typ != "OK":
            raise ImapError(f"{what} failed: {_server_text(data)}")
        return data

    def login(self, username: str, password: str) -> None:
        self._call("LOGIN", self._conn.login, username, password)

    def examine_inbox(self) -> int:
        """EXAMINE INBOX, read-only. Returns the message count."""
        data = self._call("EXAMINE INBOX", self._conn.select, "INBOX", readonly=True)
        return int(data[0] if data and data[0] is not None else b"0")

    def select_inbox(self) -> int:
        """SELECT INBOX, so that STORE works. Returns UIDVALIDITY."""
        self._call("SELECT INBOX", self._conn.select, "INBOX")
        _, values = self._conn.response("UIDVALIDITY")
        if not values or values[0] is None:
            raise ImapError("the server sent no UIDVALIDITY for INBOX")
        return int(values[0])

    def search_uids_from(self, first_uid: int) -> list[int]:
        data = self._call("UID SEARCH", self._conn.uid, "SEARCH", None, f"UID {first_uid}:*")
        return [int(token) for token in (data[0] or b"").split()]

    def fetch_raw(self, uid: int) -> bytes:
        """Fetches the whole message without setting the Seen flag."""
        data = self._call("UID FETCH", self._conn.uid, "FETCH", str(uid), "(BODY.PEEK[])")
        for item in data:
            if isinstance(item, tuple):
                return item[1]
        raise ImapError("UID FETCH returned no message")

    def set_seen(self, uid: int, seen: bool) -> None:
        self._call("UID STORE", self._conn.uid, "STORE", str(uid), "+FLAGS" if seen else "-FLAGS", r"(\Seen)")

    def close(self) -> None:
        try:
            self._conn.logout()
        except (IMAP_ERROR, OSError):
            pass


def connect(cfg: ImapConfig) -> ImapClient:
    """Opens one connection, checks the server's certificate, and logs in. The caller closes it."""
    if not cfg.username:
        raise ImapError("IMAP needs a login. Enter the username and password for this account.")
    if not cfg.password:
        raise ImapError("The password is not saved for this account. Type it again under Accounts.")
    context = ssl.create_default_context()
    conn = None
    try:
        if cfg.security == "ssl":
            conn = imaplib.IMAP4_SSL(cfg.host, cfg.port, ssl_context=context, timeout=TIMEOUT_SECONDS)
        else:
            conn = imaplib.IMAP4(cfg.host, cfg.port, timeout=TIMEOUT_SECONDS)
            if cfg.security == "starttls":
                conn.starttls(ssl_context=context)
    except (IMAP_ERROR, OSError) as exc:
        if conn is not None:
            ImapClient(conn).close()
        raise ImapError(f"connection failed: {exc}") from exc
    client = ImapClient(conn)
    try:
        client.login(cfg.username, cfg.password)
    except ImapError:
        client.close()
        raise
    return client
