from __future__ import annotations

import pytest

from app.db import connect
from tests.fakes import start_sink


@pytest.fixture
def db(tmp_path):
    conn = connect(tmp_path / "app.db")
    yield conn
    conn.close()


@pytest.fixture
def seeded(db):
    db.execute(
        "INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) "
        "VALUES (7, 'work@sl.example', 1, '2026-10-14T00:00:00+00:00')"
    )
    db.execute("INSERT INTO people (id, name) VALUES (1, 'Mom')")
    db.execute("INSERT INTO person_emails (id, person_id, email) VALUES (1, 1, 'mom@x.com')")
    db.commit()
    return db


@pytest.fixture
def sink():
    sink, ctrl = start_sink()
    yield sink
    ctrl.stop()
