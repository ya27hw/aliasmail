import pytest

from app.config import DEFAULT_LOCAL_CORS, Settings


def test_requires_master_key():
    with pytest.raises(ValueError, match="SCM_MASTER_KEY"):
        Settings.from_env({"SCM_ADMIN_TOKEN": "x" * 32})


def test_rejects_short_admin_token():
    with pytest.raises(ValueError, match="SCM_ADMIN_TOKEN"):
        Settings.from_env({"SCM_MASTER_KEY": "k", "SCM_ADMIN_TOKEN": "short"})


def test_defaults_bind_to_localhost_and_port_8795():
    s = Settings.from_env({"SCM_MASTER_KEY": "k", "SCM_ADMIN_TOKEN": "x" * 32})
    assert s.bind_host == "127.0.0.1"
    assert s.bind_port == 8795


def test_admin_token_is_optional_in_standalone():
    s = Settings.from_env({"SCM_MASTER_KEY": "k"})
    assert s.admin_token == ""


def test_token_free_server_refuses_to_listen_beyond_loopback():
    with pytest.raises(ValueError, match="127.0.0.1"):
        Settings.from_env({"SCM_MASTER_KEY": "k", "SCM_BIND_HOST": "0.0.0.0"})


def test_default_cors_origins_exclude_the_null_origin():
    assert "null" not in DEFAULT_LOCAL_CORS
