import httpx
import pytest
import respx

from app.simplelogin import SimpleLoginClient, SimpleLoginError, alias_row

BASE = "https://sl.example"
KEY = "k" * 32


def client():
    return SimpleLoginClient(BASE, KEY)


@respx.mock
def test_ensure_contact_returns_reverse_alias_address():
    route = respx.post(f"{BASE}/api/aliases/7/contacts").mock(
        return_value=httpx.Response(201, json={
            "id": 55, "reverse_alias_address": "re@sl.example", "existed": False,
        })
    )
    result = client().ensure_contact(7, "mom@x.com", "Mom")
    assert result.reverse_alias_address == "re@sl.example"
    assert result.contact_id == 55
    assert result.existed is False
    sent = route.calls.last.request
    assert sent.headers["Authentication"] == KEY
    assert b"Mom <mom@x.com>" in sent.content


@respx.mock
def test_retries_once_on_429(monkeypatch):
    monkeypatch.setattr("app.simplelogin.time.sleep", lambda s: None)
    route = respx.get(f"{BASE}/api/user_info").mock(side_effect=[
        httpx.Response(429, headers={"Retry-After": "1"}),
        httpx.Response(200, json={"name": "Sam"}),
    ])
    assert client().user_info() == {"name": "Sam"}
    assert route.call_count == 2


@respx.mock
def test_auth_failure_raises_with_status():
    respx.get(f"{BASE}/api/user_info").mock(
        return_value=httpx.Response(401, text="invalid api key")
    )
    with pytest.raises(SimpleLoginError) as exc:
        client().user_info()
    assert exc.value.status == 401


@respx.mock
def test_list_aliases_follows_pages_until_empty():
    respx.get(f"{BASE}/api/v2/aliases", params={"page_id": "0"}).mock(
        return_value=httpx.Response(200, json={"aliases": [
            {"id": 1, "email": "a@sl.example", "enabled": True},
        ]})
    )
    respx.get(f"{BASE}/api/v2/aliases", params={"page_id": "1"}).mock(
        return_value=httpx.Response(200, json={"aliases": []})
    )
    rows = [alias_row(a) for a in client().list_aliases()]
    assert rows == [{"sl_alias_id": 1, "email": "a@sl.example", "enabled": 1}]


def test_alias_row_maps_the_enabled_flag():
    row = alias_row({"id": 2, "email": "b@sl.example", "enabled": False})
    assert row == {"sl_alias_id": 2, "email": "b@sl.example", "enabled": 0}
