from __future__ import annotations

import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formatdate, formataddr, make_msgid

LOCAL_HOSTS = {"127.0.0.1", "localhost"}


class SmtpSendError(Exception):
    """Base class. Subclasses say whether the message could have left."""


class SmtpNotSent(SmtpSendError):
    """Refused or failed before the message body was accepted. Reported as failed."""

    def __init__(self, message: str, refused: dict | None = None) -> None:
        super().__init__(message)
        self.refused = refused or {}


class SmtpAmbiguous(SmtpSendError):
    """Failed during or after the message body. It may have been delivered. Never retried automatically."""


@dataclass(frozen=True)
class SmtpConfig:
    host: str
    port: int
    username: str = ""
    password: str = ""
    tls_mode: str = "starttls"  # starttls | ssl | none
    verify_cert: bool = True
    ca_file: str | None = None

    def __post_init__(self) -> None:
        if self.tls_mode not in ("starttls", "ssl", "none"):
            raise ValueError("tls_mode must be starttls, ssl or none")
        if bool(self.username) != bool(self.password):
            raise ValueError("username and password must both be set, or both left empty")

    @property
    def insecure(self) -> bool:
        """True when messages (and any login) would travel without TLS to a remote host."""
        return self.tls_mode == "none" and self.host not in LOCAL_HOSTS


def build_message(*, from_addr: str, to: list, cc: list | None = None, subject: str,
                  body: str, from_name: str = "", body_html: str = "") -> EmailMessage:
    """to and cc are lists of (display name, address) pairs. Bcc is never written to a header.

    With body_html the message is multipart/alternative: the plain text first and the HTML second, so a reader that
    cannot show HTML still has the text. The HTML is not checked here. The sender checks it first (html_check).
    """
    msg = EmailMessage()
    msg["From"] = formataddr((from_name, from_addr))
    if to:
        msg["To"] = ", ".join(formataddr(pair) for pair in to)
    if cc:
        msg["Cc"] = ", ".join(formataddr(pair) for pair in cc)
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=from_addr.split("@", 1)[1])
    msg.set_content(body)
    if body_html.strip():
        msg.add_alternative(body_html, subtype="html")
    return msg


def _describe(refused: dict) -> dict[str, str]:
    """Turns smtplib's {address: (code, text)} into {address: "code text"}."""
    out = {}
    for addr, (code, text) in refused.items():
        if isinstance(text, bytes):
            text = text.decode("utf-8", "replace")
        out[addr] = f"{code} {text}"
    return out


def send(cfg: SmtpConfig, msg: EmailMessage, from_addr: str, to_addrs: list) -> dict[str, str]:
    """Sends one message to every address in to_addrs: To, Cc and Bcc alike.

    Returns the addresses the server refused, with the reason. The message still goes to the rest.
    Raises SmtpNotSent when every recipient is refused or setup fails, and SmtpAmbiguous when the
    failure came during or after DATA.
    """
    ctx = ssl.create_default_context(cafile=cfg.ca_file)
    if not cfg.verify_cert:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    try:
        if cfg.tls_mode == "ssl":
            server = smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=20, context=ctx)
        else:
            server = smtplib.SMTP(cfg.host, cfg.port, timeout=20)
    except OSError as exc:
        raise SmtpNotSent(f"connection failed: {exc}") from exc
    with server:
        try:
            server.ehlo()
            if cfg.tls_mode == "starttls":
                server.starttls(context=ctx)
                server.ehlo()
            if cfg.username:
                server.login(cfg.username, cfg.password)
        except (smtplib.SMTPException, OSError) as exc:
            raise SmtpNotSent(f"setup or login failed: {exc}") from exc
        try:
            return _describe(server.send_message(msg, from_addr=from_addr, to_addrs=to_addrs))
        except smtplib.SMTPRecipientsRefused as exc:
            raise SmtpNotSent("every recipient was refused", refused=_describe(exc.recipients)) from exc
        except smtplib.SMTPSenderRefused as exc:
            # Refused before DATA, so the message was not accepted.
            raise SmtpNotSent(f"sender refused: {exc}") from exc
        except (smtplib.SMTPException, OSError) as exc:
            raise SmtpAmbiguous(f"failed during delivery; check the Sent folder: {exc}") from exc


PLAIN_SMTP_WARNING = "Plain SMTP: the login and the mail travel unencrypted to this host."


def check_connection(cfg: SmtpConfig) -> tuple[bool, str]:
    """Connects, does STARTTLS if set, and logs in if a username is set. Sends nothing."""
    ctx = ssl.create_default_context(cafile=cfg.ca_file)
    if not cfg.verify_cert:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    try:
        if cfg.tls_mode == "ssl":
            server = smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=20, context=ctx)
        else:
            server = smtplib.SMTP(cfg.host, cfg.port, timeout=20)
    except OSError as exc:
        return False, f"Could not connect: {exc}"
    with server:
        try:
            server.ehlo()
            if cfg.tls_mode == "starttls":
                server.starttls(context=ctx)
                server.ehlo()
            if cfg.username:
                server.login(cfg.username, cfg.password)
        except (smtplib.SMTPException, OSError) as exc:
            return False, f"Setup or login failed: {exc}"
    return True, "Connected and logged in." if cfg.username else "Connected. No login was needed."
