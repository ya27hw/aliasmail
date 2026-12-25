from __future__ import annotations

import hashlib
import logging

import pytest
from fastapi.testclient import TestClient

from app import sending, smtp_sender
from app.config import Settings
from app.db import connect
from app.main import create_app
from app.smtp_sender import SmtpAmbiguous
from tests.fakes import FakeIMAP, FakeSL
from tests.test_inbox import raw_message

ADMIN = "a" * 40
H = {"Authorization": f"Bearer {ADMIN}"}
ALIAS = {"id": 7, "email": "work@sl.example", "enabled": True}
IMAP_ON = {"enabled": True, "host": "imap.example.net", "port": 993, "security": "ssl", "login": "same",
           "username": ""}


def make(tmp_path, *, sl=None, imap=None, cors=(), web=None):
    settings = Settings(data_dir=tmp_path, master_key="test-master", admin_token=ADMIN,
                        cors_origins=tuple(cors), web_dir=web)
    sl_factory = (lambda base_url, key: sl) if sl is not None else None
    app = create_app(settings, imap_factory=imap, sl_factory=sl_factory)
    return app, TestClient(app)


def make_account(client, email="me@example.org", *, host="127.0.0.1", port=25, tls="none", username="",
                 imap=None) -> int:
    body = {"email": email, "from_name": "", "smtp": {"host": host, "port": port, "tls": tls, "username": username},
            "imap": imap or {"enabled": False}}
    resp = client.post("/api/accounts", json=body, headers=H)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def set_sl_key(client) -> None:
    assert client.put("/api/secrets/sl_api_key", json={"value": "key-123"}, headers=H).status_code == 204


def sync_aliases(client) -> None:
    assert client.post("/api/aliases/sync", headers=H).status_code == 200


def send_body(account_id, *, to=("mom@x.com",), cc=(), bcc=(), subject="Hi", body="Body") -> dict:
    return {"account_id": account_id, "sl_alias_id": 7, "to": list(to), "cc": list(cc), "bcc": list(bcc),
            "subject": subject, "body": body}


def pair(client, name="phone") -> dict:
    resp = client.post("/api/devices/pair", json={"name": name}, headers=H)
    assert resp.status_code == 201, resp.text
    return resp.json()


def db_rows(tmp_path, sql: str, args=()) -> list[dict]:
    conn = connect(tmp_path / "app.db")
    try:
        return [dict(row) for row in conn.execute(sql, args).fetchall()]
    finally:
        conn.close()


def test_settings_never_return_secret_values(tmp_path):
    app, client = make(tmp_path)
    client.put("/api/secrets/sl_api_key", json={"value": "SECRET-KEY-VALUE"}, headers=H)
    body = client.get("/api/settings", headers=H).json()
    assert body["sl_api_key_set"] is True
    assert set(body) == {"sl_base_url", "sl_api_key_set", "default_account_id", "preferences"}
    assert "SECRET-KEY-VALUE" not in client.get("/api/settings", headers=H).text


def test_secret_endpoint_is_write_only(tmp_path):
    app, client = make(tmp_path)
    assert client.put("/api/secrets/sl_api_key", json={"value": "k"}, headers=H).status_code == 204
    assert client.get("/api/secrets/sl_api_key", headers=H).status_code == 405
    assert client.put("/api/secrets/not-a-secret", json={"value": "k"}, headers=H).status_code == 422


def test_settings_rejects_unknown_keys(tmp_path):
    app, client = make(tmp_path)
    resp = client.put("/api/settings", json={"sl_base_url": "https://sl.example", "surprise": 1}, headers=H)
    assert resp.status_code == 422


def test_preferences_round_trip_and_refuse_a_large_document(tmp_path):
    app, client = make(tmp_path)
    assert client.get("/api/settings", headers=H).json()["preferences"] == {}
    saved = {"theme": "dark", "text_size": "large", "check_on_open": False}
    assert client.put("/api/settings", json={"preferences": saved}, headers=H).status_code == 200
    assert client.get("/api/settings", headers=H).json()["preferences"] == saved
    too_big = {"padding": "x" * (64 * 1024)}
    assert client.put("/api/settings", json={"preferences": too_big}, headers=H).status_code == 422
    assert client.get("/api/settings", headers=H).json()["preferences"] == saved


def test_account_secrets_are_write_only_and_named_per_account(tmp_path):
    app, client = make(tmp_path)
    acct = make_account(client)
    assert client.put(f"/api/secrets/account_{acct}_smtp_password", json={"value": "pw"},
                      headers=H).status_code == 204
    assert client.put("/api/secrets/account_999_smtp_password", json={"value": "pw"},
                      headers=H).status_code == 404
    assert client.put("/api/secrets/account_x_smtp_password", json={"value": "pw"},
                      headers=H).status_code == 422
    row = client.get("/api/accounts", headers=H).json()[0]
    assert row["smtp_password_set"] is True
    assert row["imap_password_set"] is False


def test_account_responses_never_include_passwords(tmp_path):
    app, client = make(tmp_path)
    acct = make_account(client)
    client.put(f"/api/secrets/account_{acct}_smtp_password", json={"value": "PW-SECRET-1"}, headers=H)
    assert "PW-SECRET-1" not in client.get("/api/accounts", headers=H).text


def test_only_one_account_is_default(tmp_path):
    app, client = make(tmp_path)
    make_account(client, "a@example.org")
    second = make_account(client, "b@example.org")
    assert client.patch(f"/api/accounts/{second}", json={"is_default": True}, headers=H).status_code == 200
    defaults = [a["id"] for a in client.get("/api/accounts", headers=H).json() if a["is_default"]]
    assert defaults == [second]


def test_deleting_an_account_removes_its_secrets_and_cached_mail_only(tmp_path):
    app, client = make(tmp_path, imap=lambda cfg: FakeIMAP({1: raw_message()}))
    doomed = make_account(client, "a@example.org", imap=IMAP_ON)
    keep = make_account(client, "b@example.org", imap=IMAP_ON)
    client.put(f"/api/secrets/account_{doomed}_smtp_password", json={"value": "pa"}, headers=H)
    client.put(f"/api/secrets/account_{keep}_smtp_password", json={"value": "pb"}, headers=H)
    client.post("/api/inbox/check", headers=H)
    assert client.delete(f"/api/accounts/{doomed}", headers=H).status_code == 204
    keys = {row["key"] for row in db_rows(tmp_path, "SELECT key FROM secrets")}
    assert keys == {f"account_{keep}_smtp_password"}
    assert [row["account_id"] for row in db_rows(tmp_path, "SELECT account_id FROM inbox_messages")] == [keep]
    assert [a["id"] for a in client.get("/api/accounts", headers=H).json()] == [keep]


def test_resolve_creates_once_then_reuses(tmp_path):
    sl = FakeSL(aliases=[ALIAS])
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    first = client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "mom@x.com"}, headers=H)
    second = client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "mom@x.com"}, headers=H)
    assert first.status_code == second.status_code == 200
    assert first.json()["reverse_alias_address"] == second.json()["reverse_alias_address"]
    assert sl.calls == 1


def test_resolve_reports_reused_from_simplelogin(tmp_path):
    sl = FakeSL(aliases=[ALIAS], existed=True)
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    body = client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "mom@x.com"}, headers=H).json()
    assert body["reused"] is True


def test_resolve_rejects_text_that_is_not_an_address(tmp_path):
    sl = FakeSL(aliases=[ALIAS])
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    resp = client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "not an address"}, headers=H)
    assert resp.status_code == 422
    assert "Not an address" in resp.json()["detail"]


def test_resolve_rejects_line_breaks_in_an_address(tmp_path):
    sl = FakeSL(aliases=[ALIAS])
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    resp = client.post("/api/recipients/resolve",
                       json={"sl_alias_id": 7, "address": "mom@x.com\r\nBcc: evil@x.com"}, headers=H)
    assert resp.status_code == 422
    assert sl.calls == 0


def test_resolve_refused_shows_simplelogin_text(tmp_path):
    sl = FakeSL(aliases=[ALIAS], fail_for=("blocked@x.com",))
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    resp = client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "blocked@x.com"}, headers=H)
    assert resp.status_code == 502
    assert "contact blocked" in resp.json()["detail"]


def test_send_returns_409_when_alias_is_not_synced(tmp_path):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    acct = make_account(client)
    resp = client.post("/api/send", json=send_body(acct), headers=H)
    assert resp.status_code == 409
    assert "not synced" in resp.json()["detail"]


def test_send_returns_409_when_no_account_exists(tmp_path):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    resp = client.post("/api/send", json=send_body(1), headers=H)
    assert resp.status_code == 409


def test_send_returns_the_server_reason_when_smtp_refuses(tmp_path, sink):
    sink.refuse = {"re@sl.example"}
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port)
    resp = client.post("/api/send", json=send_body(acct), headers=H)
    assert resp.status_code == 502
    assert "550" in resp.json()["detail"]


def test_send_with_cc_and_bcc_returns_each_recipient(tmp_path, sink):
    sl = FakeSL(aliases=[ALIAS], reverse_for={"to@x.com": "to-rev@sl.example", "cc@x.com": "cc-rev@sl.example",
                                              "bcc@x.com": "bcc-rev@sl.example"})
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port)
    resp = client.post("/api/send", json=send_body(acct, to=["to@x.com"], cc=["cc@x.com"], bcc=["bcc@x.com"]),
                       headers=H)
    assert resp.status_code == 200
    assert [r["kind"] for r in resp.json()["recipients"]] == ["to", "cc", "bcc"]
    assert set(sink.envelopes[0]["rcpt_tos"]) == {"to-rev@sl.example", "cc-rev@sl.example", "bcc-rev@sl.example"}


def test_send_partial_returns_200_with_partial_status(tmp_path, sink):
    sink.refuse = {"bad-rev@sl.example"}
    sl = FakeSL(aliases=[ALIAS], reverse_for={"mom@x.com": "ok-rev@sl.example", "dad@x.com": "bad-rev@sl.example"})
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port)
    resp = client.post("/api/send", json=send_body(acct, to=["mom@x.com", "dad@x.com"]), headers=H)
    assert resp.status_code == 200
    assert resp.json()["status"] == "partial"


def test_send_uses_the_chosen_account_and_logs_its_address(tmp_path, sink):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    make_account(client, "first@example.org", port=sink.port)
    second = make_account(client, "second@example.org", port=sink.port)
    assert client.post("/api/send", json=send_body(second), headers=H).status_code == 200
    sent = client.get("/api/sends", headers=H).json()[0]
    assert (sent["account_id"], sent["from_address"]) == (second, "second@example.org")


def test_send_accepts_name_and_address_text(tmp_path, sink):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port)
    resp = client.post("/api/send", json=send_body(acct, to=["Mom <mom@x.com>"]), headers=H)
    assert resp.status_code == 200
    recipient = resp.json()["recipients"][0]
    assert (recipient["name"], recipient["email"]) == ("Mom", "mom@x.com")


def test_test_smtp_returns_a_warning_for_plain_smtp(tmp_path, monkeypatch):
    class StubSMTP:
        def __init__(self, host, port, timeout=None):
            self.host = host

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def ehlo(self, *args):
            return 250, b"ok"

    monkeypatch.setattr(smtp_sender.smtplib, "SMTP", StubSMTP)
    app, client = make(tmp_path)
    acct = make_account(client, host="smtp.example.net", port=25, tls="none")
    result = client.post(f"/api/accounts/{acct}/test/smtp", headers=H).json()
    assert result["ok"] is True
    assert result["warning"] != ""


def test_test_imap_changes_nothing(tmp_path):
    fake = FakeIMAP({1: raw_message()})
    app, client = make(tmp_path, imap=lambda cfg: fake)
    acct = make_account(client, imap=IMAP_ON)
    result = client.post(f"/api/accounts/{acct}/test/imap", headers=H).json()
    assert result["ok"] is True
    assert result["total_messages"] == 1
    assert fake.log == ["EXAMINE INBOX", "LOGOUT"]


def test_send_returns_502_and_unknown_wording_on_ambiguous_smtp(tmp_path, sink, monkeypatch):
    def boom(*args, **kwargs):
        raise SmtpAmbiguous("connection dropped")

    monkeypatch.setattr(sending, "smtp_send", boom)
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port)
    resp = client.post("/api/send", json=send_body(acct), headers=H)
    assert resp.status_code == 502
    assert "May have been delivered" in resp.json()["detail"]


def test_startup_marks_interrupted_sends_unknown(tmp_path):
    app, client = make(tmp_path)
    conn = connect(tmp_path / "app.db")
    conn.execute("INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) "
                 "VALUES (7, 'work@sl.example', 1, '2026-10-21T00:00:00+00:00')")
    conn.execute("INSERT INTO sends (created_at, sl_alias_id, subject, body, status) "
                 "VALUES ('2026-10-21T00:00:00+00:00', 7, 'Hi', 'Body', 'sending')")
    conn.commit()
    conn.close()
    with TestClient(app):
        pass
    row = db_rows(tmp_path, "SELECT status, error FROM sends")[0]
    assert (row["status"], row["error"]) == ("unknown", "interrupted by restart")


def test_alias_sync_disables_aliases_that_vanished(tmp_path):
    sl = FakeSL(aliases=[ALIAS, {"id": 8, "email": "old@sl.example", "enabled": True}])
    app, client = make(tmp_path, sl=sl)
    set_sl_key(client)
    assert client.post("/api/aliases/sync", headers=H).json() == {"synced": 2, "disabled": 0}
    sl.aliases = [ALIAS]
    assert client.post("/api/aliases/sync", headers=H).json()["disabled"] == 1
    enabled = {a["sl_alias_id"]: a["enabled"] for a in client.get("/api/aliases", headers=H).json()}
    assert enabled == {7: True, 8: False}


def test_patch_alias_toggles_enabled(tmp_path):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    resp = client.patch("/api/aliases/7", headers=H, json={"enabled": False})
    assert resp.status_code == 200
    assert resp.json()["enabled"] is False
    assert client.get("/api/aliases", headers=H).json()[0]["enabled"] is False

    resp2 = client.patch("/api/aliases/7", headers=H, json={"enabled": True})
    assert resp2.status_code == 200
    assert resp2.json()["enabled"] is True
    assert client.get("/api/aliases", headers=H).json()[0]["enabled"] is True


def test_patch_alias_unknown_id_returns_404(tmp_path):
    app, client = make(tmp_path)
    resp = client.patch("/api/aliases/999", headers=H, json={"enabled": False})
    assert resp.status_code == 404


def test_inbox_list_has_no_full_body(tmp_path):
    fake = FakeIMAP({1: raw_message(body="Start " + "z" * 5000)})
    app, client = make(tmp_path, imap=lambda cfg: fake)
    make_account(client, imap=IMAP_ON)
    checks = client.post("/api/inbox/check", headers=H).json()
    assert checks[0]["ok"] is True
    rows = client.get("/api/inbox", headers=H).json()
    assert len(rows) == 1
    assert "body_text" not in rows[0]
    assert len(rows[0]["snippet"]) <= 200


def test_inbox_seen_patch_writes_the_server_first(tmp_path):
    fake = FakeIMAP({1: raw_message()})
    app, client = make(tmp_path, imap=lambda cfg: fake)
    make_account(client, imap=IMAP_ON)
    client.post("/api/inbox/check", headers=H)
    message_id = client.get("/api/inbox", headers=H).json()[0]["id"]
    assert client.patch(f"/api/inbox/{message_id}", json={"seen": True}, headers=H).status_code == 200
    assert fake.seen == {1}
    fake.fail_on = {"UID STORE"}
    assert client.patch(f"/api/inbox/{message_id}", json={"seen": False}, headers=H).status_code == 502
    assert client.get(f"/api/inbox/{message_id}", headers=H).json()["seen"] is True


def test_check_mail_reports_each_account_on_its_own(tmp_path):
    good = FakeIMAP({1: raw_message()})
    bad = FakeIMAP({}, fail_on={"UID SEARCH"})
    app, client = make(tmp_path, imap=lambda cfg: good if cfg.host == "good.example.net" else bad)
    make_account(client, "a@example.org", imap={**IMAP_ON, "host": "good.example.net"})
    make_account(client, "b@example.org", imap={**IMAP_ON, "host": "bad.example.net"})
    by_email = {r["account_email"]: r for r in client.post("/api/inbox/check", headers=H).json()}
    assert by_email["a@example.org"]["ok"] is True
    assert by_email["a@example.org"]["new_count"] == 1
    assert by_email["b@example.org"]["ok"] is False
    assert "UID SEARCH" in by_email["b@example.org"]["error"]


def test_no_secret_appears_in_logs(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    client.put("/api/secrets/sl_api_key", json={"value": "SL-KEY-SECRET-VALUE"}, headers=H)
    acct = make_account(client)
    client.put(f"/api/secrets/account_{acct}_smtp_password", json={"value": "SMTP-PW-SECRET-VALUE"}, headers=H)
    sync_aliases(client)
    client.get("/api/settings", headers=H)
    client.post("/api/recipients/resolve", json={"sl_alias_id": 7, "address": "mom@x.com"}, headers=H)
    assert "SL-KEY-SECRET-VALUE" not in caplog.text
    assert "SMTP-PW-SECRET-VALUE" not in caplog.text


def test_cors_allows_only_the_listed_origins(tmp_path):
    app, client = make(tmp_path, cors=("https://app.example",))
    allowed = client.options("/api/session", headers={"Origin": "https://app.example",
                                                       "Access-Control-Request-Method": "GET",
                                                       "Access-Control-Request-Headers": "authorization"})
    assert allowed.headers.get("access-control-allow-origin") == "https://app.example"
    refused = client.options("/api/session", headers={"Origin": "https://evil.example",
                                                       "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in refused.headers


def test_cors_refuses_a_wildcard_setting(tmp_path):
    with pytest.raises(ValueError):
        Settings.from_env({"SCM_MASTER_KEY": "m", "SCM_ADMIN_TOKEN": ADMIN, "SCM_CORS_ORIGINS": "*"})


def test_pairing_requires_the_admin_token(tmp_path):
    app, client = make(tmp_path)
    assert client.post("/api/devices/pair", json={"name": "phone"}).status_code == 401
    token = pair(client)["token"]
    device = {"Authorization": f"Bearer {token}"}
    assert client.post("/api/devices/pair", json={"name": "other"}, headers=device).status_code == 403


def test_device_token_is_shown_once_and_stored_as_a_hash(tmp_path):
    app, client = make(tmp_path)
    token = pair(client, "laptop")["token"]
    rows = db_rows(tmp_path, "SELECT token_hash FROM devices")
    assert rows[0]["token_hash"] == hashlib.sha256(token.encode("utf-8")).hexdigest()
    assert token not in str(rows)
    assert token not in client.get("/api/devices", headers=H).text


def test_device_token_works_until_it_is_revoked(tmp_path):
    app, client = make(tmp_path)
    paired = pair(client, "tablet")
    device = {"Authorization": f"Bearer {paired['token']}"}
    assert client.get("/api/session", headers=device).json() == {"authenticated": True}
    assert client.delete(f"/api/devices/{paired['id']}", headers=H).status_code == 204
    assert client.get("/api/session", headers=device).status_code == 401


def test_device_token_cannot_pair_a_new_device(tmp_path):
    app, client = make(tmp_path)
    token = pair(client)["token"]
    resp = client.post("/api/devices/pair", json={"name": "intruder"}, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 403
    assert [d["name"] for d in client.get("/api/devices", headers=H).json()] == ["phone"]


def test_list_devices_never_returns_tokens(tmp_path):
    app, client = make(tmp_path)
    pair(client, "phone")
    devices = client.get("/api/devices", headers=H).json()
    assert set(devices[0]) == {"id", "name", "created_at", "last_seen_at"}


def test_changing_the_simplelogin_address_clears_the_saved_key(tmp_path):
    app, client = make(tmp_path)
    set_sl_key(client)
    kept = client.put("/api/settings", json={"sl_base_url": "https://app.simplelogin.io"}, headers=H)
    assert kept.json()["sl_api_key_set"] is True
    moved = client.put("/api/settings", json={"sl_base_url": "https://attacker.example"}, headers=H)
    assert moved.json()["sl_api_key_set"] is False
    assert db_rows(tmp_path, "SELECT key FROM secrets WHERE key = 'sl_api_key'") == []


def test_changing_an_account_host_or_login_clears_both_saved_passwords(tmp_path):
    app, client = make(tmp_path)
    acct = make_account(client, username="me@example.org", imap=IMAP_ON)
    for kind in ("smtp", "imap"):
        assert client.put(f"/api/secrets/account_{acct}_{kind}_password", json={"value": "pw"}, headers=H).status_code == 204
    renamed = client.patch(f"/api/accounts/{acct}", json={"from_name": "Me"}, headers=H).json()
    assert renamed["smtp_password_set"] is True and renamed["imap_password_set"] is True
    moved = client.patch(f"/api/accounts/{acct}", json={"imap": {**IMAP_ON, "host": "imap2.example.net"}}, headers=H).json()
    assert moved["smtp_password_set"] is False and moved["imap_password_set"] is False


def test_a_device_token_cannot_send_a_saved_password_to_a_new_host(tmp_path):
    app, client = make(tmp_path)
    acct = make_account(client, username="me@example.org")
    assert client.put(f"/api/secrets/account_{acct}_smtp_password", json={"value": "pw-1"}, headers=H).status_code == 204
    device = {"Authorization": f"Bearer {pair(client)['token']}"}
    new_host = {"host": "attacker.example", "port": 587, "tls": "starttls", "username": "me@example.org"}
    patched = client.patch(f"/api/accounts/{acct}", json={"smtp": new_host}, headers=device)
    assert patched.status_code == 200
    assert patched.json()["smtp_password_set"] is False
    tested = client.post(f"/api/accounts/{acct}/test/smtp", headers=device).json()
    assert tested["ok"] is False
    assert "not saved" in tested["detail"]


def test_send_without_a_saved_password_returns_409(tmp_path, sink):
    app, client = make(tmp_path, sl=FakeSL(aliases=[ALIAS]))
    set_sl_key(client)
    sync_aliases(client)
    acct = make_account(client, port=sink.port, username="me@example.org")
    resp = client.post("/api/send", json=send_body(acct), headers=H)
    assert resp.status_code == 409
    assert "not saved" in resp.json()["detail"]
    assert sink.envelopes == []


def test_static_mount_only_when_dir_exists(tmp_path):
    web = tmp_path / "dist"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>built app</title>", encoding="utf-8")
    _, with_web = make(tmp_path, web=web)
    assert "built app" in with_web.get("/").text
    _, without_web = make(tmp_path / "bare")
    assert without_web.get("/").status_code == 404


def test_standalone_mode_allows_calls_without_authorization_header(tmp_path):
    settings = Settings(data_dir=tmp_path, master_key="test-master", admin_token="")
    app = create_app(settings)
    client = TestClient(app, base_url="http://localhost")
    # /api/session succeeds with no auth header
    resp = client.get("/api/session")
    assert resp.status_code == 200
    assert resp.json() == {"authenticated": True}
    # /api/settings succeeds with no auth header
    settings_resp = client.get("/api/settings")
    assert settings_resp.status_code == 200
    assert "sl_api_key_set" in settings_resp.json()


def test_token_free_server_refuses_other_host_names(tmp_path):
    settings = Settings(data_dir=tmp_path, master_key="test-master", admin_token="")
    client = TestClient(create_app(settings), base_url="http://localhost")
    resp = client.get("/api/session", headers={"host": "attacker.example"})
    assert resp.status_code == 400
