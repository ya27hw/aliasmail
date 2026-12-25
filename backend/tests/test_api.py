from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

TOKEN = "t" * 32


def make(tmp_path):
    s = Settings(data_dir=tmp_path, master_key="m", admin_token=TOKEN)
    return TestClient(create_app(s))


def test_health_is_public(tmp_path):
    assert make(tmp_path).get("/api/health").json() == {"ok": True}


def test_session_requires_the_bearer_token(tmp_path):
    client = make(tmp_path)
    assert client.get("/api/session").status_code == 401
    ok = client.get("/api/session", headers={"Authorization": f"Bearer {TOKEN}"})
    assert ok.json() == {"authenticated": True}


def test_wrong_token_is_rejected(tmp_path):
    resp = make(tmp_path).get("/api/session", headers={"Authorization": "Bearer nope"})
    assert resp.status_code == 401


def test_non_ascii_token_is_rejected_not_500(tmp_path):
    resp = make(tmp_path).get("/api/session", headers={"Authorization": "Bearer tökén".encode("utf-8")})
    assert resp.status_code == 401
