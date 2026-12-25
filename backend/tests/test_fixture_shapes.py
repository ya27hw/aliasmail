import json
from pathlib import Path

import pytest

FIX = Path(__file__).parent / "fixtures"
pytestmark = pytest.mark.skipif(not FIX.exists(), reason="run scripts/capture_sl_fixtures.py first")


def load(name: str):
    return json.loads((FIX / name).read_text(encoding="utf-8"))


def test_user_info_identifies_the_account():
    data = load("user_info.json")
    assert "email" in data or "name" in data


def test_alias_page_has_id_and_email():
    page = load("aliases_page0.json")
    assert page.get("aliases"), "no aliases in the fixture; create one in SimpleLogin first"
    assert {"id", "email"} <= set(page["aliases"][0])
