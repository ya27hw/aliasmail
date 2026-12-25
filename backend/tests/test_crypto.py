import pytest

from app.crypto import SecretBox


def test_round_trip_hides_plaintext():
    box = SecretBox("master-one")
    token = box.seal("sl-api-key-123")
    assert "sl-api-key-123" not in token
    assert box.unseal(token) == "sl-api-key-123"


def test_wrong_master_key_fails_loudly():
    token = SecretBox("master-one").seal("secret")
    with pytest.raises(ValueError, match="cannot decrypt"):
        SecretBox("master-two").unseal(token)
