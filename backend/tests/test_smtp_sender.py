import email
from email import policy

import pytest

from app.smtp_sender import SmtpConfig, SmtpNotSent, build_message, send
from tests.fakes import free_port


def test_sends_to_reverse_alias_with_the_given_from(sink):
    cfg = SmtpConfig(host="127.0.0.1", port=sink.port, tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="Hi", body="Hello")
    assert send(cfg, msg, "me@example.org", ["re@sl.example"]) == {}
    env = sink.envelopes[0]
    assert env["mail_from"] == "me@example.org"
    assert env["rcpt_tos"] == ["re@sl.example"]
    assert b"Subject: Hi" in env["content"]


def test_refused_connection_is_reported_as_not_sent():
    cfg = SmtpConfig(host="127.0.0.1", port=free_port(), tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="x", body="y")
    with pytest.raises(SmtpNotSent):
        send(cfg, msg, "me@example.org", ["re@sl.example"])


def test_plaintext_to_remote_host_is_allowed_and_flagged():
    assert SmtpConfig(host="smtp.example.net", port=587, tls_mode="none").insecure is True
    assert SmtpConfig(host="127.0.0.1", port=25, tls_mode="none").insecure is False


def test_username_without_password_is_refused():
    with pytest.raises(ValueError, match="both be set"):
        SmtpConfig(host="smtp.example.net", port=587, username="user", tls_mode="starttls")


def test_unicode_subject_and_body_survive_delivery(sink):
    cfg = SmtpConfig(host="127.0.0.1", port=sink.port, tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")],
                        subject="مرحبا", body="نص الرسالة")
    send(cfg, msg, "me@example.org", ["re@sl.example"])
    parsed = email.message_from_bytes(sink.envelopes[0]["content"], policy=policy.default)
    assert str(parsed["Subject"]) == "مرحبا"
    assert parsed.get_content().strip() == "نص الرسالة"


def test_bcc_is_in_the_envelope_but_never_in_a_header(sink):
    cfg = SmtpConfig(host="127.0.0.1", port=sink.port, tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "re1@sl.example")],
                        cc=[("", "re2@sl.example")], subject="Hi", body="Hello")
    send(cfg, msg, "me@example.org", ["re1@sl.example", "re2@sl.example", "re3@sl.example"])
    env = sink.envelopes[0]
    assert env["rcpt_tos"] == ["re1@sl.example", "re2@sl.example", "re3@sl.example"]
    assert b"Cc: re2@sl.example" in env["content"]
    assert b"Bcc:" not in env["content"]


def test_partial_refusal_returns_the_refused_addresses(sink):
    sink.refuse = {"bad@sl.example"}
    cfg = SmtpConfig(host="127.0.0.1", port=sink.port, tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "good@sl.example")],
                        cc=[("", "bad@sl.example")], subject="Hi", body="Hello")
    refused = send(cfg, msg, "me@example.org", ["good@sl.example", "bad@sl.example"])
    assert list(refused) == ["bad@sl.example"]
    assert sink.envelopes[0]["rcpt_tos"] == ["good@sl.example"]
