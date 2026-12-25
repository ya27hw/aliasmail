"""Sending a message with an HTML part: the rules for what may go out, and the multipart message that does.

The cases in REJECTED and ACCEPTED are the same ones as in frontend/src-tauri/src/html_check.rs. The desktop engine applies
the same rules, so keep the two tables in step when you change either.
"""
from __future__ import annotations

import email
from email import policy

import pytest

from app import sending
from app.html_check import MAX_HTML_BYTES, HtmlRefused, check_outgoing_html
from app.sending import SendRefused, send_email
from app.smtp_sender import SmtpConfig, build_message, send
from tests.fakes import FakeSL
from tests.test_api_contract import ALIAS, H, db_rows, make, make_account, send_body, set_sl_key, sync_aliases
from tests.test_sending import NOW, smtp_cfg

# (what it is, the HTML, a word the error must contain)
REJECTED = [
    ("script element", "<script>alert(1)</script>", "script"),
    ("script in upper case", "<SCRIPT SRC=x>", "script"),
    ("script cut off", "<p>Hi</p><script", "script"),
    ("closing script tag alone", "</script>", "script"),
    ("iframe", '<p>Hi</p><iframe src="https://example.com"></iframe>', "iframe"),
    ("object", '<object data="x"></object>', "object"),
    ("embed in upper case", "<EMBED src=x>", "embed"),
    ("form", '<form action="https://example.com"><input name=a></form>', "form"),
    ("base", '<base href="https://example.com/">', "base"),
    ("onerror", "<img src=x onerror=alert(1)>", "onerror"),
    ("handler after a slash", "<img/onerror=alert(1) src=x>", "onerror"),
    ("onclick with spaces and capitals", '<a href="x" OnClick = "go()">x</a>', "onclick"),
    ("handler on svg", "<svg onload=alert(1)>", "onload"),
    ("javascript link", '<a href="javascript:alert(1)">x</a>', "javascript"),
    ("javascript in mixed case", '<a href="JaVaScRiPt:alert(1)">x</a>', "javascript"),
    ("javascript split by a tab", '<a href="java\tscript:alert(1)">x</a>', "javascript"),
    ("javascript with a numeric entity", '<a href="&#106;avascript:alert(1)">x</a>', "javascript"),
    ("javascript with a hex entity", '<a href="jav&#x61;script:alert(1)">x</a>', "javascript"),
    ("javascript after a space", '<a href="  javascript:alert(1)">x</a>', "javascript"),
    ("javascript with an entity colon", '<a href="javascript&colon;alert(1)">x</a>', "javascript"),
    ("vbscript link", "<a href=vbscript:msgbox(1)>x</a>", "vbscript"),
    ("javascript in an image source", "<img src='javascript:alert(1)'>", "javascript"),
    ("markup hidden in an attribute", '<noscript><p title="</noscript><img src=x onerror=alert(1)>">', "onerror"),
]

# (what it is, the HTML)
ACCEPTED = [
    ("plain paragraph", "<p>Hello <b>world</b></p>"),
    ("ordinary link", '<a href="https://example.com/a?b=c&d=e">link</a>'),
    ("mail link", '<a href="mailto:me@example.org">write to me</a>'),
    ("element that only starts like form", "<formatted>text</formatted>"),
    ("element that only starts like base", "<basement>text</basement>"),
    ("custom element named like script", "<script-like>x</script-like>"),
    ("prose with on and equals", "<p>Please sign on = time</p>"),
    ("text with on and equals and no tags", "sign on = time, online = true"),
    ("the word javascript in text", "<p>The word javascript: is just text here.</p>"),
    ("attribute value with on and equals", '<p title="turn on = fun">x</p>'),
    ("data attribute with on in the name", '<div data-on-click="x">x</div>'),
    ("tag character in a title", '<p title="Use the <b> tag">x</p>'),
    ("lone less-than in text", "<p>1 < 2 and 3 > 2</p>"),
    ("image", '<img src="https://example.com/a.png" alt="photo">'),
    ("style attribute", '<p style="color: red">x</p>'),
    ("link that mentions javascript later", '<a href="https://example.com/?x=javascript:">x</a>'),
    ("editor text with a size and a colour", '<p><span style="font-size: 18px; color: #2c55d0">Big</span></p>'),
    ("editor list and quote", "<ul><li><p>One</p></li></ul><blockquote><p>Quoted</p></blockquote>"),
    ("editor heading and link", '<h2>Title</h2><p><a href="https://example.org/menu" target="_blank" rel="noopener noreferrer nofollow">menu</a></p>'),
    ("empty", ""),
    ("spaces only", "   "),
]


@pytest.mark.parametrize("what,html,word", REJECTED, ids=[case[0] for case in REJECTED])
def test_each_rejected_case_is_refused_with_an_error_that_names_the_problem(what, html, word):
    with pytest.raises(HtmlRefused) as caught:
        check_outgoing_html(html)
    assert word in str(caught.value).lower(), f"{what}: {caught.value}"


@pytest.mark.parametrize("what,html", ACCEPTED, ids=[case[0] for case in ACCEPTED])
def test_each_accepted_case_passes(what, html):
    check_outgoing_html(html)


def test_the_size_limit_is_512_kib_counted_in_bytes():
    assert MAX_HTML_BYTES == 524_288
    check_outgoing_html("a" * 524_288)
    with pytest.raises(HtmlRefused, match="512 KiB"):
        check_outgoing_html("a" * 524_289)
    # Two bytes each: 262,144 of them fit exactly, and one more does not, though it is far fewer than 524,289 letters.
    check_outgoing_html("é" * 262_144)
    with pytest.raises(HtmlRefused):
        check_outgoing_html("é" * 262_145)


def test_a_long_page_of_ordinary_html_is_checked():
    page = '<p class="a" title="b">text <b>bold</b> <a href="https://example.com/x">link</a></p>\n' * 5_000
    assert len(page) < MAX_HTML_BYTES
    check_outgoing_html(page)


def parse(raw: bytes):
    return email.message_from_bytes(raw, policy=policy.default)


def test_a_message_without_html_is_plain_text():
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="Hi", body="Hello")
    assert msg.get_content_type() == "text/plain"


def test_html_that_is_only_spaces_counts_as_none():
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="Hi", body="Hello",
                        body_html="  \n ")
    assert msg.get_content_type() == "text/plain"


def test_a_message_with_html_has_a_text_part_and_then_an_html_part():
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="Hi", body="Plain version",
                        body_html="<p><b>Bold</b> version</p>")
    assert msg.get_content_type() == "multipart/alternative"
    parts = list(msg.iter_parts())
    assert [part.get_content_type() for part in parts] == ["text/plain", "text/html"]
    assert parts[0].get_content().strip() == "Plain version"
    assert "<b>Bold</b> version" in parts[1].get_content()


def test_text_and_html_in_other_scripts_survive(sink):
    cfg = SmtpConfig(host="127.0.0.1", port=sink.port, tls_mode="none")
    msg = build_message(from_addr="me@example.org", to=[("", "re@sl.example")], subject="Café ☕",
                        body="Texte: café ☕ مرحبا", body_html="<p>HTML: café ☕ مرحبا</p>")
    send(cfg, msg, "me@example.org", ["re@sl.example"])
    parsed = parse(sink.envelopes[0]["content"])
    assert str(parsed["Subject"]) == "Café ☕"
    text, html = list(parsed.iter_parts())
    assert text.get_content().strip() == "Texte: café ☕ مرحبا"
    assert "HTML: café ☕ مرحبا" in html.get_content()


def test_the_service_sends_the_html_message_and_logs_the_id_in_its_header(seeded, sink):
    res = send_email(seeded, sl_alias_id=7, to_ids=(1,), from_address="me@example.org", subject="Hi", body="Plain",
                     body_html="<p>Rich</p>", now=NOW, sl=FakeSL(), smtp=smtp_cfg(sink.port))
    assert res.status == "sent"
    parsed = parse(sink.envelopes[0]["content"])
    assert parsed.get_content_type() == "multipart/alternative"
    logged = seeded.execute("SELECT message_id, body FROM sends WHERE id = ?", (res.send_id,)).fetchone()
    assert str(parsed["Message-ID"]) == logged["message_id"]
    # The history keeps the plain text, as it always has.
    assert logged["body"] == "Plain"


def test_the_service_refuses_bad_html_before_any_call_or_row(seeded, sink):
    sl = FakeSL()
    with pytest.raises(SendRefused, match="script"):
        send_email(seeded, sl_alias_id=7, to_ids=(1,), from_address="me@example.org", subject="Hi", body="Plain",
                   body_html="<p>Hi</p><script>x()</script>", now=NOW, sl=sl, smtp=smtp_cfg(sink.port))
    assert sl.calls == 0
    assert sink.envelopes == []
    assert seeded.execute("SELECT COUNT(*) FROM sends").fetchone()[0] == 0


def api(tmp_path, sink):
    sl = FakeSL(aliases=[ALIAS])
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    account = make_account(client, port=sink.port)
    calls_after_setup = sl.calls
    return client, sl, account, calls_after_setup


def test_the_api_sends_text_and_html_as_a_multipart_alternative_message(tmp_path, sink):
    client, sl, account, _ = api(tmp_path, sink)
    body = send_body(account, body="Plain version") | {"body_html": "<p><b>Bold</b> version</p>"}
    resp = client.post("/api/send", json=body, headers=H)
    assert resp.status_code == 200, resp.text
    parsed = parse(sink.envelopes[0]["content"])
    assert parsed.get_content_type() == "multipart/alternative"
    text, html = list(parsed.iter_parts())
    assert text.get_content().strip() == "Plain version"
    assert "<b>Bold</b> version" in html.get_content()


def test_the_api_still_sends_plain_text_when_there_is_no_html_field(tmp_path, sink):
    client, sl, account, _ = api(tmp_path, sink)
    assert client.post("/api/send", json=send_body(account), headers=H).status_code == 200
    assert parse(sink.envelopes[0]["content"]).get_content_type() == "text/plain"
    empty = client.post("/api/send", json=send_body(account) | {"body_html": ""}, headers=H)
    assert empty.status_code == 200
    assert parse(sink.envelopes[1]["content"]).get_content_type() == "text/plain"


# One case of each rule goes through the whole route. The table above covers the rules themselves.
API_CASES = [case for case in REJECTED if case[0] in {
    "script element", "iframe", "object", "embed in upper case", "form", "base", "onerror", "handler after a slash",
    "javascript link", "javascript with a numeric entity", "vbscript link",
}]


@pytest.mark.parametrize("what,html,word", API_CASES, ids=[case[0] for case in API_CASES])
def test_the_api_refuses_bad_html_with_422_and_leaves_no_trace(tmp_path, sink, what, html, word):
    client, sl, account, calls_after_setup = api(tmp_path, sink)
    resp = client.post("/api/send", json=send_body(account) | {"body_html": html}, headers=H)
    assert resp.status_code == 422, resp.text
    assert word in resp.json()["detail"].lower()
    # Nothing reached SimpleLogin or the mail server, and nothing was stored, not even the recipient.
    assert sl.calls == calls_after_setup
    assert sink.envelopes == []
    assert db_rows(tmp_path, "SELECT id FROM sends") == []
    assert db_rows(tmp_path, "SELECT id FROM people") == []
    assert db_rows(tmp_path, "SELECT id FROM person_emails") == []


def test_the_api_refuses_html_over_512_kib(tmp_path, sink):
    client, sl, account, calls_after_setup = api(tmp_path, sink)
    resp = client.post("/api/send", json=send_body(account) | {"body_html": "a" * (MAX_HTML_BYTES + 1)}, headers=H)
    assert resp.status_code == 422
    assert "512 KiB" in resp.json()["detail"]
    assert sl.calls == calls_after_setup
    assert sink.envelopes == []


def test_the_api_accepts_html_of_exactly_512_kib(tmp_path, sink):
    client, sl, account, _ = api(tmp_path, sink)
    resp = client.post("/api/send", json=send_body(account) | {"body_html": "a" * MAX_HTML_BYTES}, headers=H)
    assert resp.status_code == 200, resp.text


def test_the_request_still_refuses_unknown_fields(tmp_path, sink):
    client, sl, account, _ = api(tmp_path, sink)
    resp = client.post("/api/send", json=send_body(account) | {"body_markdown": "x"}, headers=H)
    assert resp.status_code == 422
