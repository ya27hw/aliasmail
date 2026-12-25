// Conversations. A thread is the set of stored messages that are linked to one another by Message-ID: received mail
// and mail this app sent. Nothing is merged by subject, and nothing here touches the mail server.
//
// The links are the ones mail itself carries:
// - a received message links to the stored message whose Message-ID is its In-Reply-To, or one of its References;
// - a sent message links to the received messages that name its Message-ID.
// Both directions are followed, breadth first, so a reply reaches the message it answers and the other way round.

use std::collections::{HashSet, VecDeque};

use chrono::DateTime;
use rusqlite::{params, Connection};

use crate::db::ThreadItem;

/// A thread never lists more than this many messages, so a loop of replies cannot keep the search running.
pub const MAX_THREAD_ITEMS: usize = 100;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Kind {
    Received,
    Sent,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Received => "received",
            Kind::Sent => "sent",
        }
    }
}

struct Node {
    kind: Kind,
    id: i64,
    // The message's own Message-ID in the form used to compare, or empty when it has none. An empty one never links.
    own: String,
    // The IDs it names as the messages it answers. Only a received message names any.
    parents: Vec<String>,
    date: String,
    // The moment the message is dated, in milliseconds. Messages whose date cannot be read sort first.
    instant: i64,
    from: String,
    subject: String,
    snippet: String,
    seen: bool,
}

/// The IDs in a stored Message-ID, In-Reply-To or References value, in the form used to compare: no angle brackets, no
/// spaces, lower case. The sync stores them without brackets and this app stores its own with them, so both are
/// accepted. Empty entries are dropped, so a message without an ID can never be linked to another one.
fn link_ids(raw: &str) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for part in raw.split(|c: char| c.is_whitespace() || c == '<' || c == '>') {
        let id = part.to_ascii_lowercase();
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

fn instant_of(text: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(text.trim()).ok().map(|date| date.timestamp_millis())
}

const RECEIVED_SELECT: &str = "SELECT id, message_id, in_reply_to, references_header, date_header, received_at,
        from_name, from_address, subject, substr(body_text, 1, 120), seen
    FROM inbox_messages";

const SENT_SELECT: &str = "SELECT s.id, s.message_id, s.created_at, COALESCE(a.email, ''), s.from_address, s.subject,
        substr(s.body, 1, 120)
    FROM sends s
    LEFT JOIN aliases a ON a.sl_alias_id = s.sl_alias_id";

fn received_node(r: &rusqlite::Row) -> rusqlite::Result<Node> {
    let own = link_ids(&r.get::<_, String>(1)?).into_iter().next().unwrap_or_default();
    let mut parents = link_ids(&r.get::<_, String>(2)?);
    for id in link_ids(&r.get::<_, String>(3)?) {
        if !parents.contains(&id) {
            parents.push(id);
        }
    }
    let date_header: String = r.get(4)?;
    let received_at: String = r.get(5)?;
    // A message that came without a readable date is placed by the time it was stored.
    let instant = instant_of(&date_header).or_else(|| instant_of(&received_at)).unwrap_or(i64::MIN);
    let date = if date_header.trim().is_empty() { received_at } else { date_header };
    let from_name: String = r.get(6)?;
    let from_address: String = r.get(7)?;
    Ok(Node {
        kind: Kind::Received,
        id: r.get(0)?,
        own,
        parents,
        date,
        instant,
        from: if from_name.trim().is_empty() { from_address } else { from_name },
        subject: r.get(8)?,
        snippet: r.get(9)?,
        seen: r.get::<_, i64>(10)? == 1,
    })
}

fn sent_node(r: &rusqlite::Row) -> rusqlite::Result<Node> {
    let own = link_ids(&r.get::<_, String>(1)?).into_iter().next().unwrap_or_default();
    let date: String = r.get(2)?;
    let alias_email: String = r.get(3)?;
    let from_address: String = r.get(4)?;
    Ok(Node {
        kind: Kind::Sent,
        id: r.get(0)?,
        own,
        parents: Vec::new(),
        instant: instant_of(&date).unwrap_or(i64::MIN),
        date,
        // What the recipient saw as the sender is the alias. The mailbox it went out through is the fallback.
        from: if alias_email.is_empty() { from_address } else { alias_email },
        subject: r.get(5)?,
        snippet: r.get(6)?,
        seen: false,
    })
}

fn nodes(
    conn: &Connection,
    sql: &str,
    arg: &str,
    make: fn(&rusqlite::Row) -> rusqlite::Result<Node>,
) -> Result<Vec<Node>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let found = stmt
        .query_map(params![arg], make)
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(found)
}

// The stored messages whose own Message-ID is this one. The ID is compared without brackets and in lower case.
fn received_with_id(conn: &Connection, id: &str) -> Result<Vec<Node>, String> {
    let sql = format!("{RECEIVED_SELECT} WHERE message_id <> '' AND lower(trim(message_id, '<> ')) = ?1");
    nodes(conn, &sql, id, received_node)
}

fn sent_with_id(conn: &Connection, id: &str) -> Result<Vec<Node>, String> {
    let sql = format!("{SENT_SELECT} WHERE s.message_id <> '' AND lower(trim(s.message_id, '<> ')) = ?1");
    nodes(conn, &sql, id, sent_node)
}

// The received messages that name this ID in their In-Reply-To or their References. The stored lists are IDs separated
// by spaces, so the ID is looked for between spaces and never as a piece of a longer one.
fn received_naming(conn: &Connection, id: &str) -> Result<Vec<Node>, String> {
    let sql = format!(
        "{RECEIVED_SELECT}
         WHERE instr(' ' || lower(replace(replace(in_reply_to, '<', ' '), '>', ' ')) || ' ', ?1) > 0
            OR instr(' ' || lower(replace(replace(references_header, '<', ' '), '>', ' ')) || ' ', ?1) > 0"
    );
    nodes(conn, &sql, &format!(" {id} "), received_node)
}

/// The conversation that the inbox message `inbox_id` belongs to, oldest first, with that message marked `current`. A
/// message with no links is a thread of itself. An id that is not in the inbox is an error.
pub fn get_thread(conn: &Connection, inbox_id: i64) -> Result<Vec<ThreadItem>, String> {
    let start = nodes(conn, &format!("{RECEIVED_SELECT} WHERE id = ?1"), &inbox_id.to_string(), received_node)?
        .into_iter()
        .next()
        .ok_or_else(|| "Unknown message.".to_string())?;
    let start_key = (start.kind, start.id);

    let mut known: HashSet<(Kind, i64)> = HashSet::from([start_key]);
    let mut queue: VecDeque<Node> = VecDeque::from([start]);
    let mut found: Vec<Node> = Vec::new();
    while let Some(node) = queue.pop_front() {
        // Once the thread is full nothing more is looked up. What was already found is still listed.
        if known.len() < MAX_THREAD_ITEMS {
            let mut neighbours: Vec<Node> = Vec::new();
            for parent in &node.parents {
                neighbours.extend(received_with_id(conn, parent)?);
                neighbours.extend(sent_with_id(conn, parent)?);
            }
            if !node.own.is_empty() {
                neighbours.extend(received_naming(conn, &node.own)?);
            }
            for other in neighbours {
                if known.len() >= MAX_THREAD_ITEMS {
                    break;
                }
                if known.insert((other.kind, other.id)) {
                    queue.push_back(other);
                }
            }
        }
        found.push(node);
    }

    // Oldest first, by the moment and not by the text of the date, because dates carry the sender's own time zone.
    found.sort_by(|a, b| {
        (a.instant, &a.date, a.kind.as_str(), a.id).cmp(&(b.instant, &b.date, b.kind.as_str(), b.id))
    });
    Ok(found
        .into_iter()
        .map(|node| ThreadItem {
            current: (node.kind, node.id) == start_key,
            kind: node.kind.as_str().to_string(),
            id: node.id,
            date: node.date,
            from: node.from,
            subject: node.subject,
            snippet: node.snippet,
            seen: node.seen,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use rusqlite::params;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'smtp.example.org', 587, 'starttls')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) VALUES (7, 'work@sl.example', 1, 'a')", []).unwrap();
        conn
    }

    // A message in the inbox. The IDs are stored the way the sync stores them: no angle brackets, several separated by
    // a space.
    #[allow(clippy::too_many_arguments)]
    fn add_received(
        conn: &Connection,
        id: i64,
        message_id: &str,
        in_reply_to: &str,
        references: &str,
        date_header: &str,
        from: (&str, &str),
        subject: &str,
        seen: bool,
    ) {
        conn.execute(
            "INSERT INTO inbox_messages (id, account_id, uidvalidity, uid, message_id, in_reply_to, references_header,
                                         from_name, from_address, subject, date_header, received_at, body_text, seen)
             VALUES (?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, '2026-10-22T00:00:00+00:00', ?, ?)",
            params![id, id, message_id, in_reply_to, references, from.0, from.1, subject, date_header, format!("Text of {subject}"), i64::from(seen)],
        )
        .unwrap();
    }

    // A message this app sent. The app stores the Message-ID with its angle brackets.
    fn add_sent(conn: &Connection, id: i64, message_id: &str, created_at: &str, subject: &str, body: &str) {
        conn.execute(
            "INSERT INTO sends (id, created_at, sl_alias_id, subject, body, status, account_id, from_address, message_id)
             VALUES (?, ?, 7, ?, ?, 'sent', 1, 'me@example.org', ?)",
            params![id, created_at, subject, body, message_id],
        )
        .unwrap();
    }

    fn shape(items: &[ThreadItem]) -> Vec<(&str, i64, bool)> {
        items.iter().map(|i| (i.kind.as_str(), i.id, i.current)).collect()
    }

    // One send, a reply to it, and a reply to that reply. The reply's date has an offset of +02:00, so an ordering by
    // the text of the date would put it after the second reply. The real order is by the moment.
    fn conversation() -> Connection {
        let conn = db();
        add_sent(&conn, 1, "<s1@example.org>", "2026-10-20T10:00:00+00:00", "Question", "Can you help me with the form?");
        add_received(&conn, 10, "r1@example.net", "s1@example.org", "s1@example.org", "2026-10-20T13:00:00+02:00", ("Ana", "ana@example.net"), "Re: Question", true);
        add_received(&conn, 11, "r2@example.net", "r1@example.net", "s1@example.org r1@example.net", "2026-10-20T12:30:00+00:00", ("", "ana@example.net"), "Re: Re: Question", false);
        // Rows that are not part of it. One has the same subject, which must not join a thread. Two have no IDs.
        add_received(&conn, 12, "", "", "", "2026-10-20T09:00:00+00:00", ("Bob", "bob@example.net"), "Unrelated", false);
        add_received(&conn, 13, "other@example.net", "", "", "2026-10-20T09:30:00+00:00", ("Cy", "cy@example.net"), "Re: Question", false);
        add_received(&conn, 14, "", "", "", "2026-10-20T09:45:00+00:00", ("Di", "di@example.net"), "Also unrelated", false);
        conn
    }

    #[test]
    fn a_conversation_of_one_send_and_two_replies_is_found_from_a_reply_in_date_order() {
        let conn = conversation();
        let thread = get_thread(&conn, 10).unwrap();
        // By the moment: the send at 10:00Z, the first reply at 11:00Z (13:00 at +02:00), the second at 12:30Z.
        assert_eq!(shape(&thread), vec![("sent", 1, false), ("received", 10, true), ("received", 11, false)]);
    }

    #[test]
    fn the_same_conversation_is_found_from_any_of_its_messages() {
        let conn = conversation();
        let from_last = get_thread(&conn, 11).unwrap();
        assert_eq!(shape(&from_last), vec![("sent", 1, false), ("received", 10, false), ("received", 11, true)]);
        // A reply that names the send only in its References still reaches it.
        add_received(&conn, 20, "late@example.net", "gone@example.net", "s1@example.org gone@example.net", "2026-10-21T08:00:00+00:00", ("Ana", "ana@example.net"), "Re: Question", false);
        let thread = get_thread(&conn, 20).unwrap();
        assert_eq!(
            shape(&thread),
            vec![("sent", 1, false), ("received", 10, false), ("received", 11, false), ("received", 20, true)]
        );
    }

    #[test]
    fn each_item_carries_what_the_thread_view_shows() {
        let conn = conversation();
        let thread = get_thread(&conn, 11).unwrap();
        assert_eq!(
            thread[0],
            ThreadItem {
                kind: "sent".to_string(),
                id: 1,
                date: "2026-10-20T10:00:00+00:00".to_string(),
                // What the recipient saw: the alias, not the mailbox the message went out through.
                from: "work@sl.example".to_string(),
                subject: "Question".to_string(),
                snippet: "Can you help me with the form?".to_string(),
                seen: false,
                current: false,
            }
        );
        assert_eq!(
            thread[1],
            ThreadItem {
                kind: "received".to_string(),
                id: 10,
                date: "2026-10-20T13:00:00+02:00".to_string(),
                from: "Ana".to_string(),
                subject: "Re: Question".to_string(),
                snippet: "Text of Re: Question".to_string(),
                seen: true,
                current: false,
            }
        );
        // A sender with no name is shown by address, and the read state is the message's own.
        assert_eq!(thread[2].from, "ana@example.net");
        assert!(!thread[2].seen);
        assert_eq!(thread.iter().filter(|i| i.current).count(), 1);
    }

    #[test]
    fn a_message_with_no_links_is_a_thread_of_itself_even_when_other_rows_have_no_ids() {
        let conn = conversation();
        let thread = get_thread(&conn, 12).unwrap();
        assert_eq!(shape(&thread), vec![("received", 12, true)]);
        // The same-subject message is not merged either.
        let other = get_thread(&conn, 13).unwrap();
        assert_eq!(shape(&other), vec![("received", 13, true)]);
    }

    #[test]
    fn two_replies_to_the_same_send_share_a_thread() {
        let conn = db();
        add_sent(&conn, 1, "<s1@example.org>", "2026-10-20T10:00:00+00:00", "Hello", "Hi");
        add_received(&conn, 10, "a@example.net", "s1@example.org", "s1@example.org", "2026-10-20T11:00:00+00:00", ("A", "a@example.net"), "Re: Hello", false);
        add_received(&conn, 11, "b@example.net", "s1@example.org", "s1@example.org", "2026-10-20T12:00:00+00:00", ("B", "b@example.net"), "Re: Hello", false);
        assert_eq!(shape(&get_thread(&conn, 10).unwrap()), vec![("sent", 1, false), ("received", 10, true), ("received", 11, false)]);
    }

    #[test]
    fn ids_match_with_or_without_brackets_and_in_any_case() {
        let conn = db();
        add_sent(&conn, 1, "<S1@Example.ORG>", "2026-10-20T10:00:00+00:00", "Hello", "Hi");
        add_received(&conn, 10, "<a@example.net>", "<s1@example.org>", "<s1@example.org>", "2026-10-20T11:00:00+00:00", ("A", "a@example.net"), "Re: Hello", false);
        assert_eq!(shape(&get_thread(&conn, 10).unwrap()), vec![("sent", 1, false), ("received", 10, true)]);
    }

    #[test]
    fn a_reply_that_names_no_stored_message_is_alone() {
        let conn = db();
        add_received(&conn, 10, "a@example.net", "missing@example.net", "missing@example.net", "2026-10-20T11:00:00+00:00", ("A", "a@example.net"), "Re: Hello", false);
        add_received(&conn, 11, "b@example.net", "missing@example.net", "missing@example.net", "2026-10-20T12:00:00+00:00", ("B", "b@example.net"), "Re: Hello", false);
        // Both name a parent that is not stored. They share no stored message, and the subject is never used.
        assert_eq!(shape(&get_thread(&conn, 10).unwrap()), vec![("received", 10, true)]);
    }

    #[test]
    fn a_message_without_a_date_uses_the_time_it_was_stored() {
        let conn = db();
        add_received(&conn, 10, "a@example.net", "", "", "", ("A", "a@example.net"), "No date", false);
        let thread = get_thread(&conn, 10).unwrap();
        assert_eq!(thread[0].date, "2026-10-22T00:00:00+00:00");
    }

    #[test]
    fn an_unknown_message_is_an_error() {
        let conn = db();
        assert!(get_thread(&conn, 404).is_err());
    }

    #[test]
    fn a_loop_of_replies_ends_at_one_hundred_items() {
        let conn = db();
        // Each message answers the next one, and the last answers the first, so the links form a ring of 150.
        for i in 0..150 {
            let id = format!("m{i}@example.net");
            let parent = format!("m{}@example.net", (i + 1) % 150);
            add_received(&conn, i + 1, &id, &parent, &parent, "2026-10-20T11:00:00+00:00", ("A", "a@example.net"), "Ring", false);
        }
        let thread = get_thread(&conn, 1).unwrap();
        assert_eq!(thread.len(), 100);
        assert_eq!(thread.iter().filter(|i| i.current).count(), 1);
        let mut ids: Vec<i64> = thread.iter().map(|i| i.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 100, "no message is listed twice");
        assert!(ids.contains(&1));
    }

    #[test]
    fn a_message_that_names_itself_is_not_listed_twice() {
        let conn = db();
        add_received(&conn, 10, "a@example.net", "a@example.net", "a@example.net", "2026-10-20T11:00:00+00:00", ("A", "a@example.net"), "Self", false);
        assert_eq!(shape(&get_thread(&conn, 10).unwrap()), vec![("received", 10, true)]);
    }

    #[test]
    fn link_ids_are_split_cleaned_and_never_empty() {
        assert_eq!(link_ids("<A@x.org> b@x.org  <A@X.org>"), vec!["a@x.org".to_string(), "b@x.org".to_string()]);
        assert!(link_ids("").is_empty());
        assert!(link_ids("  <> ").is_empty());
    }
}
