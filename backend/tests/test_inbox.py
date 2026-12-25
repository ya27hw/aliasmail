from __future__ import annotations

import imaplib
import logging
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage

import pytest

from app import inbox
from app.accounts import delete_account, imap_config_for, save_account
from app.crypto import SecretBox
from app.imap_client import ImapClient, ImapConfig, ImapError, connect
from tests.fakes import FakeIMAP

NOW = datetime(2026, 10, 21, 9, 0, tzinfo=timezone.utc)
IMAP_ERROR = imaplib.IMAP4.error  # captured before a test swaps imaplib.IMAP4 for a stub


def raw_message(*, subject="Hello", body="Plain body.", from_="Ana <ana@example.org>",
                message_id="<m@example.org>", in_reply_to="", references="", html_only=False) -> bytes:
    msg = EmailMessage()
    msg["From"] = from_
    msg["To"] = "you@sl.example"
    msg["Subject"] = subject
    msg["Date"] = "Tue, 20 Oct 2026 09:00:00 +0000"
    msg["Message-ID"] = message_id
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
    if references:
        msg["References"] = references
    if html_only:
        msg.set_content(f"<p>{body}</p>", subtype="html")
    else:
        msg.set_content(body)
    return msg.as_bytes()


def make_account(db, box, email="me@example.org", *, login="same", imap_username="", imap_password=None) -> int:
    data = {"email": email, "from_name": "", "smtp_host": "smtp.example.net", "smtp_port": 587,
            "smtp_tls": "starttls", "smtp_username": email, "imap_enabled": 1,
            "imap_host": "imap.example.net", "imap_port": 993, "imap_security": "ssl",
            "imap_login": login, "imap_username": imap_username}
    return save_account(db, box, data, smtp_password="smtp-pw", imap_password=imap_password)


def imap_cfg(security="ssl") -> ImapConfig:
    return ImapConfig(host="imap.example.net", port=993, security=security, username="me@example.org",
                      password="pw")


def sync(db, box, account_id, fake):
    return inbox.sync_account(db, box, account_id=account_id, now=NOW, client_factory=lambda cfg: fake)


def state(db, account_id):
    return db.execute("SELECT * FROM imap_state WHERE account_id = ?", (account_id,)).fetchone()


def first_row_id(db) -> int:
    return db.execute("SELECT id FROM inbox_messages ORDER BY id LIMIT 1").fetchone()[0]


def test_connect_refuses_a_login_with_no_saved_password():
    with pytest.raises(ImapError, match="not saved"):
        connect(ImapConfig("imap.example.net", 993, "ssl", "me@example.org", ""))


def test_imap_test_connection_changes_nothing():
    fake = FakeIMAP({1: raw_message(), 2: raw_message(subject="Two")})
    before = dict(fake.messages)
    result = inbox.test_connection(imap_cfg(), client_factory=lambda cfg: fake)
    assert (result.ok, result.total_messages) == (True, 2)
    assert fake.messages == before and fake.seen == set()
    assert fake.log == ["EXAMINE INBOX", "LOGOUT"]


def test_imap_plain_connection_is_flagged_insecure():
    assert ImapConfig("mail.example.net", 143, "none", "u", "p").insecure is True
    assert ImapConfig("localhost", 143, "none", "u", "p").insecure is False
    assert ImapConfig("mail.example.net", 993, "ssl", "u", "p").insecure is False
    fake = FakeIMAP({1: raw_message()})
    remote = inbox.test_connection(ImapConfig("mail.example.net", 143, "none", "u", "p"),
                                   client_factory=lambda cfg: fake)
    local = inbox.test_connection(ImapConfig("localhost", 143, "none", "u", "p"),
                                  client_factory=lambda cfg: fake)
    assert remote.warning != ""
    assert local.warning == ""


def test_imap_verifies_the_certificate_for_ssl_and_starttls(monkeypatch):
    contexts = []

    class StubSSL:
        def __init__(self, host, port, ssl_context=None, timeout=None):
            contexts.append(ssl_context)
            raise IMAP_ERROR("stop after the handshake")

    class StubPlain:
        def __init__(self, host, port, timeout=None):
            pass

        def starttls(self, ssl_context=None):
            contexts.append(ssl_context)
            raise IMAP_ERROR("stop after STARTTLS")

        def logout(self):
            return "BYE", []

    monkeypatch.setattr(imaplib, "IMAP4_SSL", StubSSL)
    monkeypatch.setattr(imaplib, "IMAP4", StubPlain)
    with pytest.raises(ImapError):
        connect(imap_cfg("ssl"))
    with pytest.raises(ImapError):
        connect(imap_cfg("starttls"))
    assert len(contexts) == 2
    for ctx in contexts:
        assert ctx.verify_mode == ssl.CERT_REQUIRED
        assert ctx.check_hostname is True


def test_sync_stores_new_messages_once(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({1: raw_message(subject="One"), 2: raw_message(subject="Two"),
                     3: raw_message(subject="Three")})
    first = sync(db, box, account_id, fake)
    second = sync(db, box, account_id, fake)
    assert (first.new_count, first.reset, first.error) == (3, False, "")
    assert (second.new_count, second.error) == (0, "")
    assert db.execute("SELECT COUNT(*) FROM inbox_messages").fetchone()[0] == 3


def test_sync_reads_with_peek_and_never_sets_seen(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({1: raw_message(), 2: raw_message()})
    sync(db, box, account_id, fake)
    assert [c for c in fake.log if c.startswith("UID FETCH")] == [
        "UID FETCH 1 (BODY.PEEK[])", "UID FETCH 2 (BODY.PEEK[])"]
    assert not any(c.startswith("UID STORE") for c in fake.log)
    assert fake.seen == set()
    assert db.execute("SELECT COUNT(*) FROM inbox_messages WHERE seen = 1").fetchone()[0] == 0


def test_uidvalidity_change_rebuilds_only_that_account(db):
    box = SecretBox("master")
    a = make_account(db, box, "a@example.org")
    b = make_account(db, box, "b@example.org")
    sync(db, box, b, FakeIMAP({1: raw_message(subject="B1")}, uidvalidity=7))
    sync(db, box, a, FakeIMAP({1: raw_message(subject="A1")}, uidvalidity=5))
    rebuilt = sync(db, box, a, FakeIMAP({1: raw_message(subject="A-new")}, uidvalidity=6))
    assert rebuilt.reset is True
    subjects_a = db.execute("SELECT subject FROM inbox_messages WHERE account_id = ?", (a,)).fetchall()
    assert [r[0] for r in subjects_a] == ["A-new"]
    rows_b = db.execute("SELECT subject, uidvalidity FROM inbox_messages WHERE account_id = ?", (b,)).fetchall()
    assert [tuple(r) for r in rows_b] == [("B1", 7)]
    assert (state(db, b)["uidvalidity"], state(db, b)["last_uid"]) == (7, 1)


def test_uid_search_ignores_uids_at_or_below_last_uid(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({uid: raw_message(subject=f"m{uid}") for uid in range(1, 6)})
    sync(db, box, account_id, fake)
    fake.log.clear()
    quiet = sync(db, box, account_id, fake)  # the server answers "UID 6:*" with UID 5, already stored
    assert quiet.new_count == 0
    assert not any(c.startswith("UID FETCH") for c in fake.log)
    fake.messages[6] = raw_message(subject="m6")
    fake.log.clear()
    news = sync(db, box, account_id, fake)
    assert news.new_count == 1
    assert [c for c in fake.log if c.startswith("UID FETCH")] == ["UID FETCH 6 (BODY.PEEK[])"]


def test_first_sync_is_capped_at_200(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({uid: raw_message(subject=f"m{uid}") for uid in range(1, 251)})
    result = sync(db, box, account_id, fake)
    assert result.new_count == 200
    stored = [r[0] for r in db.execute("SELECT uid FROM inbox_messages ORDER BY uid").fetchall()]
    assert stored == list(range(51, 251))
    assert len([c for c in fake.log if c.startswith("UID FETCH")]) == 200
    assert state(db, account_id)["last_uid"] == 250


def test_sync_error_keeps_the_cache(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({1: raw_message(), 2: raw_message()})
    sync(db, box, account_id, fake)
    fake.messages[3] = raw_message(subject="Three")
    fake.fail_on = {"UID FETCH"}
    failed = sync(db, box, account_id, fake)
    assert "UID FETCH" in failed.error
    assert db.execute("SELECT COUNT(*) FROM inbox_messages").fetchone()[0] == 2
    assert (state(db, account_id)["last_uid"], state(db, account_id)["last_error"]) == (2, failed.error)
    fake.fail_on = set()
    recovered = sync(db, box, account_id, fake)
    assert (recovered.new_count, recovered.error) == (1, "")
    assert state(db, account_id)["last_error"] == ""


def test_set_seen_writes_the_server_first(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({1: raw_message()})
    sync(db, box, account_id, fake)
    row_id = first_row_id(db)
    inbox.set_seen(db, box, message_row_id=row_id, seen=True, client_factory=lambda cfg: fake)
    assert fake.seen == {1}
    assert db.execute("SELECT seen FROM inbox_messages WHERE id = ?", (row_id,)).fetchone()[0] == 1
    fake.fail_on = {"UID STORE"}
    with pytest.raises(ImapError):
        inbox.set_seen(db, box, message_row_id=row_id, seen=False, client_factory=lambda cfg: fake)
    assert fake.seen == {1}
    assert db.execute("SELECT seen FROM inbox_messages WHERE id = ?", (row_id,)).fetchone()[0] == 1


def test_only_allowed_imap_commands_are_sent(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    fake = FakeIMAP({1: raw_message(), 2: raw_message()})
    inbox.test_connection(imap_cfg(), client_factory=lambda cfg: fake)
    sync(db, box, account_id, fake)
    row_id = first_row_id(db)
    inbox.set_seen(db, box, message_row_id=row_id, seen=True, client_factory=lambda cfg: fake)
    inbox.set_seen(db, box, message_row_id=row_id, seen=False, client_factory=lambda cfg: fake)
    verbs = {" ".join(c.split()[:2]) for c in fake.log}
    assert verbs <= {"EXAMINE INBOX", "SELECT INBOX", "UID SEARCH", "UID FETCH", "UID STORE", "LOGOUT"}
    assert all(c == "SELECT INBOX" for c in fake.log if c.startswith("SELECT"))
    for forbidden in ("EXPUNGE", "MOVE", "COPY", "APPEND", "CREATE", "DELETE", "RENAME", "\\Deleted"):
        assert not any(forbidden in c for c in fake.log)


def test_message_without_plain_text_says_so(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    sync(db, box, account_id, FakeIMAP({1: raw_message(html_only=True)}))
    assert inbox.get_message(db, first_row_id(db))["body_text"] == "(no plain-text part)"


def test_body_is_cut_at_the_limit(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    big = ("abcdefghij" * 7 + "\n") * 9000  # about 639 KB of plain text
    sync(db, box, account_id, FakeIMAP({1: raw_message(body=big)}))
    body = inbox.get_message(db, first_row_id(db))["body_text"]
    assert body.endswith("(truncated)")
    assert len(body.encode("utf-8")) <= 512 * 1024 + len("\n\n(truncated)")


def test_list_inbox_has_no_full_body(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    body = "Start of the message. " + "y" * 3000
    sync(db, box, account_id, FakeIMAP({1: raw_message(body=body)}))
    rows = inbox.list_inbox(db)
    assert len(rows) == 1
    assert "body_text" not in rows[0]
    assert rows[0]["snippet"].startswith("Start of the message.")
    assert len(rows[0]["snippet"]) == 200


def test_replying_to_matches_in_reply_to_against_sent_message_ids(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    db.execute("INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) "
               "VALUES (7, 'work@sl.example', 1, ?)", (NOW.isoformat(),))
    cur = db.execute("INSERT INTO sends (created_at, sl_alias_id, subject, body, status, message_id) "
                     "VALUES (?, 7, 'Hello', 'Body', 'sent', '<sent1@example.org>')", (NOW.isoformat(),))
    send_id = cur.lastrowid
    db.commit()
    fake = FakeIMAP({
        1: raw_message(subject="Direct", in_reply_to="<sent1@example.org>"),
        2: raw_message(subject="Via references", references="<old@example.org> <sent1@example.org>"),
        3: raw_message(subject="Unrelated", in_reply_to="<other@example.org>"),
    })
    sync(db, box, account_id, fake)
    rows = {r["subject"]: r for r in inbox.list_inbox(db)}
    assert rows["Direct"]["replying_to"]["send_id"] == send_id
    assert rows["Direct"]["replying_to"]["subject"] == "Hello"
    assert rows["Direct"]["replying_to"]["sl_alias_id"] == 7
    assert rows["Via references"]["replying_to"]["send_id"] == send_id
    assert rows["Unrelated"]["replying_to"] is None


def test_deleting_an_account_removes_its_cached_mail_only(db):
    box = SecretBox("master")
    doomed = make_account(db, box, "a@example.org")
    keep = make_account(db, box, "b@example.org")
    sync(db, box, doomed, FakeIMAP({1: raw_message()}))
    sync(db, box, keep, FakeIMAP({1: raw_message(subject="Keep")}))
    delete_account(db, doomed)
    assert [r[0] for r in db.execute("SELECT account_id FROM inbox_messages").fetchall()] == [keep]
    assert db.execute("SELECT COUNT(*) FROM imap_state WHERE account_id = ?", (doomed,)).fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM imap_state WHERE account_id = ?", (keep,)).fetchone()[0] == 1


def test_no_message_body_or_password_appears_in_logs(db, caplog, monkeypatch):
    assert imaplib.Debug == 0
    caplog.set_level(logging.DEBUG)
    box = SecretBox("master")
    account_id = make_account(db, box, login="own", imap_username="reader", imap_password="imap-pw-SECRET")
    fake = FakeIMAP({1: raw_message(body="BODY-MARKER-XYZ")})
    sync(db, box, account_id, fake)
    inbox.set_seen(db, box, message_row_id=first_row_id(db), seen=True, client_factory=lambda cfg: fake)
    sync(db, box, account_id, FakeIMAP({1: raw_message(body="BODY-MARKER-XYZ")}, fail_on={"UID FETCH"}))

    class StubSSL:
        def __init__(self, host, port, ssl_context=None, timeout=None):
            pass

        def login(self, username, password):
            raise IMAP_ERROR("[AUTHENTICATIONFAILED] Invalid credentials")

        def logout(self):
            return "BYE", []

    monkeypatch.setattr(imaplib, "IMAP4_SSL", StubSSL)
    result = inbox.test_connection(ImapConfig("imap.example.net", 993, "ssl", "reader", "imap-pw-SECRET"))
    assert result.ok is False
    assert "imap-pw-SECRET" not in result.detail
    assert "BODY-MARKER-XYZ" not in caplog.text
    assert "imap-pw-SECRET" not in caplog.text


def test_set_seen_refuses_when_uidvalidity_changed(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    sync(db, box, account_id, FakeIMAP({1: raw_message()}, uidvalidity=1))
    row_id = first_row_id(db)
    rebuilt = FakeIMAP({1: raw_message()}, uidvalidity=2)
    with pytest.raises(ImapError):
        inbox.set_seen(db, box, message_row_id=row_id, seen=True, client_factory=lambda cfg: rebuilt)
    assert rebuilt.seen == set()
    assert db.execute("SELECT seen FROM inbox_messages WHERE id = ?", (row_id,)).fetchone()[0] == 0


def test_get_message_changes_no_flag(db):
    box = SecretBox("master")
    account_id = make_account(db, box)
    sync(db, box, account_id, FakeIMAP({1: raw_message()}))
    row_id = first_row_id(db)
    message = inbox.get_message(db, row_id)
    assert message["seen"] is False
    assert message["body_text"].startswith("Plain body.")
    assert message["account_email"] == "me@example.org"
    assert db.execute("SELECT seen FROM inbox_messages WHERE id = ?", (row_id,)).fetchone()[0] == 0


def test_imap_config_for_same_login_uses_the_sending_password(db):
    box = SecretBox("master")
    same = make_account(db, box, "me@example.org", login="same")
    own = make_account(db, box, "other@example.org", login="own", imap_username="reader",
                       imap_password="imap-pw")
    assert imap_config_for(db, box, same) == ImapConfig("imap.example.net", 993, "ssl",
                                                        "me@example.org", "smtp-pw")
    assert imap_config_for(db, box, own) == ImapConfig("imap.example.net", 993, "ssl", "reader", "imap-pw")


class RecordingIMAP:
    """Stands in for imaplib.IMAP4 and records each call the production ImapClient makes."""

    def __init__(self, messages) -> None:
        self.calls = []
        self.messages = messages  # uid -> raw RFC 822 bytes

    def select(self, mailbox="INBOX", readonly=False):
        self.calls.append(("EXAMINE" if readonly else "SELECT", (mailbox,)))
        return "OK", [b"1"]

    def response(self, code):
        return code, [b"1"]

    def uid(self, command, *args):
        args = tuple(a for a in args if a is not None)
        self.calls.append((f"UID {command}", args))
        if command == "SEARCH":
            return "OK", [b"1"]
        if command == "FETCH":
            return "OK", [(b"1 (UID 1 BODY[] {1})", self.messages[1]), b")"]
        return "OK", [b"done"]

    def logout(self):
        self.calls.append(("LOGOUT", ()))
        return "BYE", []


def test_production_client_sends_only_the_allowed_commands():
    stub = RecordingIMAP({1: raw_message()})
    client = ImapClient(stub)
    assert client.examine_inbox() == 1
    client.select_inbox()
    client.search_uids_from(1)
    client.fetch_raw(1)
    client.set_seen(1, True)
    client.close()
    assert stub.calls == [
        ("EXAMINE", ("INBOX",)),
        ("SELECT", ("INBOX",)),
        ("UID SEARCH", ("UID 1:*",)),
        ("UID FETCH", ("1", "(BODY.PEEK[])")),
        ("UID STORE", ("1", "+FLAGS", "(\\Seen)")),
        ("LOGOUT", ()),
    ]
