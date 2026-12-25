def test_schema_creates_all_tables(db):
    names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {"settings", "secrets", "aliases", "people",
            "person_emails", "contact_links", "sends", "send_recipients",
            "accounts", "imap_state", "inbox_messages",
            "devices"} <= names


def test_foreign_keys_are_enforced(db):
    assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_deleting_a_person_removes_their_emails(seeded):
    seeded.execute("DELETE FROM people WHERE id = 1")
    seeded.commit()
    assert seeded.execute("SELECT COUNT(*) FROM person_emails").fetchone()[0] == 0
