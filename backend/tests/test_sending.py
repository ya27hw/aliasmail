import email
from datetime import datetime, timezone
from email import policy

import pytest

from app import sending
from app.sending import SendRefused, send_email
from app.simplelogin import SimpleLoginError
from app.smtp_sender import SmtpAmbiguous, SmtpConfig, SmtpNotSent
from tests.fakes import FakeSL

NOW = datetime(2026, 10, 14, 9, 0, tzinfo=timezone.utc)


def smtp_cfg(port: int) -> SmtpConfig:
    return SmtpConfig(host="127.0.0.1", port=port, tls_mode="none")


def add_person(conn, person_id: int, name: str, email_addr: str) -> None:
    conn.execute("INSERT INTO people (id, name) VALUES (?, ?)", (person_id, name))
    conn.execute("INSERT INTO person_emails (id, person_id, email) VALUES (?, ?, ?)",
                 (person_id, person_id, email_addr))
    conn.commit()


def run(conn, sink, sl=None, from_address="me@example.org", to=(1,), cc=(), bcc=()):
    return send_email(
        conn, sl_alias_id=7, to_ids=to, cc_ids=cc, bcc_ids=bcc, from_address=from_address,
        subject="Hi", body="Hello", now=NOW, sl=sl or FakeSL(), smtp=smtp_cfg(sink.port),
    )


def test_happy_path_sends_to_reverse_alias_and_logs_sent(seeded, sink):
    res = run(seeded, sink)
    assert res.status == "sent"
    assert res.recipients[0]["reverse_alias_address"] == "re@sl.example"
    env = sink.envelopes[0]
    assert env["mail_from"] == "me@example.org"
    assert env["rcpt_tos"] == ["re@sl.example"]
    row = seeded.execute("SELECT status FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert row["status"] == "sent"


def test_second_send_reuses_the_contact_link(seeded, sink):
    sl = FakeSL()
    run(seeded, sink, sl=sl)
    run(seeded, sink, sl=sl)
    assert sl.calls == 1
    assert len(sink.envelopes) == 2


def test_unsynced_alias_is_refused_before_any_call(seeded, sink):
    sl = FakeSL()
    with pytest.raises(SendRefused, match="not synced"):
        send_email(
            seeded, sl_alias_id=99, to_ids=(1,), from_address="me@example.org",
            subject="Hi", body="Hello", now=NOW, sl=sl, smtp=smtp_cfg(sink.port),
        )
    assert sl.calls == 0
    assert sink.envelopes == []


def test_any_from_address_is_passed_to_smtp_unchanged(seeded, sink):
    res = run(seeded, sink, from_address="whoever@example.net")
    assert res.status == "sent"
    assert sink.envelopes[0]["mail_from"] == "whoever@example.net"


def test_simplelogin_failure_is_logged_failed(seeded, sink):
    with pytest.raises(SimpleLoginError):
        run(seeded, sink, sl=FakeSL(fail=True))
    assert seeded.execute("SELECT status FROM sends").fetchone()["status"] == "failed"


def test_refused_before_data_is_logged_failed(seeded, sink, monkeypatch):
    def refused(cfg, msg, from_addr, to_addrs):
        raise SmtpNotSent("sender refused")
    monkeypatch.setattr(sending, "smtp_send", refused)
    with pytest.raises(SmtpNotSent):
        run(seeded, sink)
    assert seeded.execute("SELECT status FROM sends").fetchone()["status"] == "failed"


def test_ambiguous_smtp_failure_is_logged_unknown(seeded, sink, monkeypatch):
    def boom(cfg, msg, from_addr, to_addrs):
        raise SmtpAmbiguous("lost after DATA")
    monkeypatch.setattr(sending, "smtp_send", boom)
    with pytest.raises(SmtpAmbiguous):
        run(seeded, sink)
    assert seeded.execute("SELECT status FROM sends").fetchone()["status"] == "unknown"


def test_sent_message_keeps_subject_and_body_in_history(seeded, sink):
    res = run(seeded, sink)
    row = seeded.execute("SELECT subject, body FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert row["subject"] == "Hi"
    assert row["body"] == "Hello"


def test_cc_and_bcc_get_reverse_addresses_and_bcc_stays_out_of_headers(seeded, sink):
    add_person(seeded, 2, "Dad", "dad@x.com")
    add_person(seeded, 3, "Bob", "bob@x.com")
    sl = FakeSL(reverse_for={"dad@x.com": "re-dad@sl.example", "bob@x.com": "re-bob@sl.example"})
    res = run(seeded, sink, sl=sl, to=(1,), cc=(2,), bcc=(3,))
    assert res.status == "sent"
    env = sink.envelopes[0]
    assert env["rcpt_tos"] == ["re@sl.example", "re-dad@sl.example", "re-bob@sl.example"]
    headers = email.message_from_bytes(env["content"], policy=policy.default)
    assert "re-dad@sl.example" in str(headers["Cc"])
    assert headers["Bcc"] is None
    assert "re-bob@sl.example" not in str(headers["To"]) + str(headers["Cc"])


def test_a_person_appears_once_even_if_listed_twice(seeded, sink):
    res = run(seeded, sink, to=(1,), cc=(1,))
    assert res.status == "sent"
    assert sink.envelopes[0]["rcpt_tos"] == ["re@sl.example"]


def test_one_recipient_that_cannot_be_resolved_blocks_the_whole_send(seeded, sink):
    add_person(seeded, 2, "Dad", "dad@x.com")
    with pytest.raises(SimpleLoginError):
        run(seeded, sink, sl=FakeSL(fail_for={"dad@x.com"}), to=(1,), cc=(2,))
    assert sink.envelopes == []
    row = seeded.execute("SELECT status, error FROM sends").fetchone()
    assert row["status"] == "failed"
    assert "Dad" in row["error"]


def test_partial_smtp_refusal_is_logged_partial(seeded, sink):
    add_person(seeded, 3, "Bob", "bob@x.com")
    sink.refuse = {"re-bob@sl.example"}
    sl = FakeSL(reverse_for={"bob@x.com": "re-bob@sl.example"})
    res = run(seeded, sink, sl=sl, to=(1,), bcc=(3,))
    assert res.status == "partial"
    assert sink.envelopes[0]["rcpt_tos"] == ["re@sl.example"]
    row = seeded.execute("SELECT status FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert row["status"] == "partial"
    bob = seeded.execute(
        "SELECT error FROM send_recipients WHERE send_id = ? AND email = 'bob@x.com'", (res.send_id,)
    ).fetchone()
    assert "550" in bob["error"]


def test_plaintext_send_is_flagged_insecure_in_history(seeded, monkeypatch):
    monkeypatch.setattr(sending, "smtp_send", lambda cfg, msg, from_addr, to_addrs: {})
    res = send_email(
        seeded, sl_alias_id=7, to_ids=(1,), from_address="me@example.org",
        subject="Hi", body="Hello", now=NOW, sl=FakeSL(),
        smtp=SmtpConfig(host="smtp.example.net", port=587, tls_mode="none"),
    )
    assert res.status == "sent"
    assert res.insecure is True
    row = seeded.execute("SELECT insecure FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert row["insecure"] == 1


def test_from_address_and_message_id_are_logged(seeded, sink):
    res = run(seeded, sink, from_address="me@example.org")
    row = seeded.execute("SELECT from_address, message_id FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert row["from_address"] == "me@example.org"
    assert row["message_id"].startswith("<") and row["message_id"].endswith(">")


def test_each_send_gets_its_own_message_id_matching_the_header(seeded, sink):
    run(seeded, sink)
    run(seeded, sink)
    ids = [r["message_id"] for r in seeded.execute("SELECT message_id FROM sends ORDER BY id")]
    assert ids[0] != ids[1]
    headers = email.message_from_bytes(sink.envelopes[1]["content"], policy=policy.default)
    assert str(headers["Message-ID"]) == ids[1]
