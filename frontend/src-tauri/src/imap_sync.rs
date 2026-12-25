use imap::types::{Flag, NameAttribute};
use mail_parser::MimeHeaders;
use native_tls::TlsConnector;
use rusqlite::{params, Connection};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};

use crate::db::is_inbox;

// The largest HTML part kept for one message. A bigger one is dropped, and the text is still shown.
const MAX_HTML_BYTES: usize = 2 * 1024 * 1024;
// How many of the newest messages in a folder each check looks at.
const RECENT: u32 = 50;

type Session = imap::Session<native_tls::TlsStream<TcpStream>>;

fn login_session(host: &str, port: u16, security: &str, username: &str, password: &str) -> Result<Session, String> {
    if !matches!(security, "ssl" | "starttls") {
        return Err("Choose SSL/TLS or STARTTLS for receiving in Accounts.".into());
    }
    let timeout = std::time::Duration::from_secs(15);
    let stream = (host, port).to_socket_addrs()
        .map_err(|_| "Check the receiving server address and your internet connection.")?
        .take(4)
        .find_map(|addr| TcpStream::connect_timeout(&addr, timeout).ok())
        .ok_or("Could not reach the receiving server. Check the address and port.")?;
    stream.set_read_timeout(Some(timeout)).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(timeout)).map_err(|e| e.to_string())?;
    let tls = TlsConnector::new().map_err(|e| e.to_string())?;
    let client = if security == "starttls" {
        let mut client = imap::Client::new(stream);
        client.read_greeting().map_err(|e| e.to_string())?;
        client.secure(host, &tls).map_err(|e| format!("IMAP STARTTLS failed: {e}"))?
    } else {
        let socket = tls.connect(host, stream).map_err(|e| format!("IMAP TLS failed: {e}"))?;
        let mut client = imap::Client::new(socket);
        client.read_greeting().map_err(|e| e.to_string())?;
        client
    };
    let session = client
        .login(username, password)
        .map_err(|(e, _)| format!("IMAP login error: {}", e))?;
    Ok(session)
}

pub fn test_imap(
    host: &str,
    port: u16,
    security: &str,
    username: &str,
    password: &str,
) -> Result<(u32, String), String> {
    let mut session = login_session(host, port, security, username, password)?;
    let mailbox = session
        .select("INBOX")
        .map_err(|e| format!("Failed to select INBOX: {}", e))?;

    let total = mailbox.exists;
    let detail = format!("Connected. INBOX has {} messages.", total);
    let _ = session.logout();
    Ok((total, detail))
}

/// A folder on the server. `name` is the name the server gave it. EXAMINE and STORE take that name.
#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub name: String,
    // The role the server gives the folder, such as "Sent", or an empty string when it has none.
    pub special_use: String,
}

// The roles a server marks with a special-use attribute, such as \Sent.
const ROLES: [&str; 8] = ["Sent", "Drafts", "Trash", "Junk", "Archive", "All", "Flagged", "Important"];

/// The role of a folder from its attributes, such as "Sent" for \Sent. Empty when no attribute names a role.
pub fn special_use_of(attributes: &[&str]) -> String {
    attributes
        .iter()
        .find_map(|attribute| {
            let role = attribute.strip_prefix('\\')?;
            ROLES.iter().find(|known| known.eq_ignore_ascii_case(role)).map(|known| known.to_string())
        })
        .unwrap_or_default()
}

/// Lists the folders the account has, INBOX first. A folder that cannot be selected holds no mail of its own, so it is
/// left out.
pub fn list_folders(host: &str, port: u16, security: &str, username: &str, password: &str) -> Result<Vec<Folder>, String> {
    let mut session = login_session(host, port, security, username, password)?;
    let folders = list_folders_in(&mut session);
    let _ = session.logout();
    folders
}

fn list_folders_in<T: Read + Write>(session: &mut imap::Session<T>) -> Result<Vec<Folder>, String> {
    let names = session
        .list(Some(""), Some("*"))
        .map_err(|e| format!("Failed to list folders: {}", e))?;
    let mut folders: Vec<Folder> = names
        .iter()
        .filter(|name| !name.attributes().iter().any(|a| matches!(a, NameAttribute::NoSelect)))
        .map(|name| {
            let attributes: Vec<String> = name
                .attributes()
                .iter()
                .filter_map(|a| match a {
                    NameAttribute::Custom(text) => Some(text.to_string()),
                    _ => None,
                })
                .collect();
            let refs: Vec<&str> = attributes.iter().map(String::as_str).collect();
            Folder {
                name: name.name().to_string(),
                special_use: special_use_of(&refs),
            }
        })
        .collect();
    folders.sort_by(|a, b| is_inbox(&b.name).cmp(&is_inbox(&a.name)).then_with(|| a.name.cmp(&b.name)));
    Ok(folders)
}

// How many IDs of a message's In-Reply-To and References are kept. A header can list far more than any thread needs,
// and the newest IDs are the ones that name the messages it answers.
const MAX_IN_REPLY_TO: usize = 10;
const MAX_REFERENCES: usize = 50;

/// The IDs of an In-Reply-To or References header as bare IDs separated by one space, oldest first. Only the newest
/// `keep_last` are kept.
fn join_ids(value: &mail_parser::HeaderValue, keep_last: usize) -> String {
    let ids: Vec<String> = value
        .as_text_list()
        .unwrap_or_default()
        .into_iter()
        // An ID has no spaces, and a space inside one would break the list it is stored in.
        .map(|id| id.split_whitespace().collect::<String>())
        .filter(|id| !id.is_empty())
        .collect();
    ids[ids.len().saturating_sub(keep_last)..].join(" ")
}

// Mail from these sites is social, and so is mail from any subdomain of them.
const SOCIAL_DOMAINS: [&str; 11] = [
    "facebookmail.com",
    "facebook.com",
    "linkedin.com",
    "twitter.com",
    "x.com",
    "instagram.com",
    "pinterest.com",
    "reddit.com",
    "tiktok.com",
    "youtube.com",
    "meetup.com",
];

// True when the sender's domain is a social site, or a subdomain of one. The dot is part of the test, so "box.com" is not
// a subdomain of "x.com".
fn is_social_sender(address: &str) -> bool {
    let domain = address.rsplit_once('@').map_or("", |(_, domain)| domain).trim().trim_end_matches('.').to_ascii_lowercase();
    SOCIAL_DOMAINS.iter().any(|social| {
        domain == *social || domain.strip_suffix(social).is_some_and(|before| before.ends_with('.'))
    })
}

// True when the message has this header with something in it.
fn has_header(parsed: &mail_parser::Message, name: &'static str) -> bool {
    parsed.header_raw(name).is_some_and(|value| !value.trim().is_empty())
}

/// The category a received message is shown under, worked out from its headers once, when it is stored. The first rule
/// that fits wins:
///
/// 1. "social": the sender's domain is a social site, or a subdomain of one;
/// 2. "newsletters": a List-Id header, or a Precedence header of "list";
/// 3. "promotions": a List-Unsubscribe header, or a Precedence header of "bulk";
/// 4. "primary": anything else.
///
/// Mail stored before categories existed keeps "primary", because the headers were not kept to work it out again.
pub fn classify(parsed: &mail_parser::Message, from_address: &str) -> &'static str {
    let precedence = parsed.header_raw("Precedence").map(|value| value.trim().to_ascii_lowercase()).unwrap_or_default();
    if is_social_sender(from_address) {
        "social"
    } else if has_header(parsed, "List-Id") || precedence == "list" {
        "newsletters"
    } else if has_header(parsed, "List-Unsubscribe") || precedence == "bulk" {
        "promotions"
    } else {
        "primary"
    }
}

/// The fields the Inbox keeps from one raw message.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredMail {
    pub from_name: String,
    pub from_address: String,
    pub to_header: String,
    pub subject: String,
    // The Message-ID, In-Reply-To and References as bare IDs, with no angle brackets. In-Reply-To and References hold
    // several IDs separated by one space, the oldest first.
    pub message_id: String,
    pub in_reply_to: String,
    pub references: String,
    // "primary", "social", "promotions" or "newsletters".
    pub category: String,
    pub date_header: Option<String>,
    pub body_text: String,
    pub body_html: String,
}

/// Reads the fields the Inbox keeps from the bytes of one message. Both the text and the HTML part are kept.
pub fn parse_stored(raw: &[u8]) -> Option<StoredMail> {
    let parsed = mail_parser::MessageParser::default().parse(raw)?;
    let first_from = parsed.from().and_then(|f| f.first());
    let from_name = first_from
        .and_then(|a| a.name().map(|n| n.to_string()))
        .unwrap_or_default();
    let from_address = first_from
        .and_then(|a| a.address().map(|addr| addr.to_string()))
        .unwrap_or_default();
    let to_header = parsed
        .to()
        .map(|addrs| {
            addrs
                .iter()
                .filter_map(|a| a.address().map(|s| s.to_string()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    // Only a real text/html part that is not an attachment counts. The parser would otherwise build
    // HTML from a plain-text body.
    let has_html_part = parsed
        .parts
        .iter()
        .any(|part| part.is_text_html() && part.attachment_name().is_none());
    let body_html = if has_html_part {
        parsed.body_html(0).map(|c| c.to_string()).unwrap_or_default()
    } else {
        String::new()
    };

    let category = classify(&parsed, &from_address).to_string();

    Some(StoredMail {
        from_name,
        from_address,
        to_header,
        subject: parsed.subject().unwrap_or("").to_string(),
        message_id: parsed.message_id().unwrap_or("").to_string(),
        in_reply_to: join_ids(parsed.in_reply_to(), MAX_IN_REPLY_TO),
        references: join_ids(parsed.references(), MAX_REFERENCES),
        category,
        date_header: parsed.date().map(|d| d.to_rfc3339()),
        body_text: parsed.body_text(0).map(|c| c.to_string()).unwrap_or_default(),
        body_html: crate::inline_images::embed(body_html, &parsed, MAX_HTML_BYTES),
    })
}

/// What one folder check found. `recent` has the newest messages in the folder with their read state. `fresh` has the
/// ones among them that are not stored yet, with their text.
#[derive(Debug, Clone)]
pub struct Pulled {
    pub folder: String,
    pub uidvalidity: u32,
    pub recent: Vec<(u32, bool)>,
    pub fresh: Vec<(u32, bool, StoredMail)>,
}

/// The outcome of checking one folder. A folder that fails does not stop the others.
pub struct FolderPull {
    pub folder: String,
    pub result: Result<Pulled, String>,
}

/// The (UIDVALIDITY, UID) pairs already stored for one folder. A check downloads the text of the others only.
pub fn stored_uids(conn: &Connection, account_id: i64, folder: &str) -> rusqlite::Result<HashSet<(u32, u32)>> {
    // Copies are remembered as well, so a message kept only as a copy in this folder is not downloaded again.
    let mut stmt = conn.prepare(
        "SELECT uidvalidity, uid FROM inbox_messages WHERE account_id = ? AND folder = ?
         UNION
         SELECT uidvalidity, uid FROM inbox_copies WHERE account_id = ? AND folder = ?",
    )?;
    let rows = stmt.query_map(params![account_id, folder, account_id, folder], |row| {
        Ok((row.get::<_, i64>(0)? as u32, row.get::<_, i64>(1)? as u32))
    })?;
    rows.collect()
}

/// Asks the server what is new in each folder. Folders are opened with EXAMINE, which is read-only, and BODY.PEEK keeps
/// the server's read state as it is. This makes no database changes, so the caller runs it without the database lock.
/// `folders` lists each folder with the pairs already stored for it.
pub fn fetch_folders(
    host: &str,
    port: u16,
    security: &str,
    username: &str,
    password: &str,
    folders: &[(String, HashSet<(u32, u32)>)],
) -> Result<Vec<FolderPull>, String> {
    let mut session = login_session(host, port, security, username, password)?;
    let pulls = folders
        .iter()
        .map(|(folder, known)| FolderPull {
            folder: folder.clone(),
            result: pull_folder(&mut session, folder, known),
        })
        .collect();
    let _ = session.logout();
    Ok(pulls)
}

fn pull_folder(session: &mut Session, folder: &str, known: &HashSet<(u32, u32)>) -> Result<Pulled, String> {
    let mailbox = session
        .examine(folder)
        .map_err(|e| format!("Failed to open {}: {}", folder, e))?;
    let uidvalidity = mailbox.uid_validity.unwrap_or(0);
    let total = mailbox.exists;
    if total == 0 {
        return Ok(Pulled {
            folder: folder.to_string(),
            uidvalidity,
            recent: Vec::new(),
            fresh: Vec::new(),
        });
    }
    let start = if total > RECENT { total - (RECENT - 1) } else { 1 };
    // The flags come first, which is light. Text is downloaded only for messages this app has not stored.
    let flags = session
        .fetch(format!("{}:{}", start, total), "(UID FLAGS)")
        .map_err(|e| format!("Failed to read {}: {}", folder, e))?;
    let recent: Vec<(u32, bool)> = flags
        .iter()
        .filter_map(|msg| msg.uid.map(|uid| (uid, is_seen(msg.flags()))))
        .collect();
    let wanted: Vec<String> = recent
        .iter()
        .filter(|(uid, _)| !known.contains(&(uidvalidity, *uid)))
        .map(|(uid, _)| uid.to_string())
        .collect();
    let mut fresh = Vec::new();
    if !wanted.is_empty() {
        let bodies = session
            .uid_fetch(wanted.join(","), "(UID FLAGS BODY.PEEK[])")
            .map_err(|e| format!("Failed to fetch messages from {}: {}", folder, e))?;
        for msg in bodies.iter() {
            let Some(uid) = msg.uid else { continue };
            let Some(body) = msg.body() else { continue };
            let Some(mail) = parse_stored(body) else { continue };
            fresh.push((uid, is_seen(msg.flags()), mail));
        }
    }
    Ok(Pulled {
        folder: folder.to_string(),
        uidvalidity,
        recent,
        fresh,
    })
}

fn is_seen(flags: &[Flag]) -> bool {
    flags.iter().any(|flag| matches!(flag, Flag::Seen))
}

/// Writes what the server had. This runs under the database lock and makes no network calls. A folder's first check
/// stores its messages without counting them as new, so a folder that is newly checked does not announce its history.
pub fn store_pulls(conn: &mut Connection, account_id: i64, pulls: &[Pulled]) -> Result<usize, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut new_count = 0;
    for pull in pulls {
        let had_mail = folder_has_mail(&tx, account_id, &pull.folder)?;
        for (uid, seen) in &pull.recent {
            tx.execute(
                "UPDATE inbox_messages SET seen = ? WHERE account_id = ? AND folder = ? AND uidvalidity = ? AND uid = ?",
                params![i64::from(*seen), account_id, &pull.folder, pull.uidvalidity, uid],
            )
            .map_err(|e| e.to_string())?;
        }
        for (uid, seen, mail) in &pull.fresh {
            let stored = store_message(&tx, account_id, &pull.folder, pull.uidvalidity, *uid, *seen, mail, &now);
            if stored && had_mail {
                new_count += 1;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(new_count)
}

fn folder_has_mail(tx: &rusqlite::Transaction, account_id: i64, folder: &str) -> Result<bool, String> {
    tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM inbox_messages WHERE account_id = ? AND folder = ?)",
        params![account_id, folder],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Stores one new message and reports whether it was stored. A Message-ID that is already stored is the same mail seen in
/// another folder. Gmail's All Mail holds a copy of every message, so that copy is not stored again.
fn store_message(
    tx: &rusqlite::Transaction,
    account_id: i64,
    folder: &str,
    uidvalidity: u32,
    uid: u32,
    seen: bool,
    mail: &StoredMail,
    now: &str,
) -> bool {
    if !mail.message_id.is_empty() {
        let known: Option<(String, u32, u32)> = tx
            .query_row(
                "SELECT folder, uidvalidity, uid FROM inbox_messages WHERE account_id = ? AND message_id = ? ORDER BY id LIMIT 1",
                params![account_id, &mail.message_id],
                |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as u32, row.get::<_, i64>(2)? as u32)),
            )
            .ok();
        if let Some((known_folder, known_validity, known_uid)) = known {
            if known_folder == folder {
                // The server rebuilt this folder, so the same message has a new UIDVALIDITY and UID. The stored row follows
                // it, so the server's read flags reach it again.
                let _ = tx.execute(
                    "UPDATE inbox_messages SET uidvalidity = ?, uid = ?, seen = ?
                     WHERE account_id = ? AND folder = ? AND uidvalidity = ? AND uid = ?",
                    params![uidvalidity, uid, i64::from(seen), account_id, folder, known_validity, known_uid],
                );
            } else {
                // A copy in another folder. It is recorded, so the next check does not download it again.
                let _ = tx.execute(
                    "INSERT OR IGNORE INTO inbox_copies (account_id, folder, uidvalidity, uid) VALUES (?, ?, ?, ?)",
                    params![account_id, folder, uidvalidity, uid],
                );
            }
            return false;
        }
    }
    let date_header = mail.date_header.clone().unwrap_or_else(|| now.to_string());
    let inserted = tx.execute(
        "INSERT OR IGNORE INTO inbox_messages (
            account_id, folder, uidvalidity, uid, message_id, in_reply_to, references_header,
            from_name, from_address, to_header, subject, date_header, received_at, body_text, body_html, seen, category
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            account_id,
            folder,
            uidvalidity,
            uid,
            &mail.message_id,
            &mail.in_reply_to,
            &mail.references,
            &mail.from_name,
            &mail.from_address,
            &mail.to_header,
            &mail.subject,
            &date_header,
            now,
            &mail.body_text,
            &mail.body_html,
            i64::from(seen),
            &mail.category,
        ],
    );
    matches!(inserted, Ok(1))
}

/// Older caches kept the HTML but discarded related image parts. Retrieve just
/// this message on request. A changed folder or body must never replace the copy.
pub fn restore_images(
    host: &str, port: u16, security: &str, username: &str, password: &str,
    folder: &str, validity: u32, uid: u32, original: &str,
) -> Result<String, String> {
    let mut session = login_session(host, port, security, username, password)?;
    let result = restore_in_session(&mut session, folder, validity, uid, original);
    let _ = session.logout();
    result
}

fn restore_in_session<T: Read + Write>(
    session: &mut imap::Session<T>, folder: &str, validity: u32, uid: u32, original: &str,
) -> Result<String, String> {
    let unavailable = || "Embedded pictures are unavailable for this message.".to_string();
    let mailbox = session.examine(folder).map_err(|_| unavailable())?;
    if validity == 0 || uid == 0 || mailbox.uid_validity != Some(validity) {
        return Err(unavailable());
    }
    let messages = session.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").map_err(|_| unavailable())?;
    let raw = messages.iter().find(|m| m.uid == Some(uid)).and_then(|m| m.body()).ok_or_else(unavailable)?;
    let mail = mail_parser::MessageParser::default().parse(raw).ok_or_else(unavailable)?;
    if mail.body_html(0).as_deref() != Some(original) {
        return Err(unavailable());
    }
    let updated = crate::inline_images::embed(original.to_owned(), &mail, MAX_HTML_BYTES);
    if updated.is_empty() || updated == original { return Err(unavailable()); }
    Ok(updated)
}

/// Sets or clears \Seen on the server for one message, in the folder it lives in. The folder is selected for writing,
/// and this is the only call that changes anything on the server. If the server has rebuilt the folder since the message
/// was stored, its UID now means another message, so nothing is changed.
pub fn set_seen_on_server(
    host: &str,
    port: u16,
    security: &str,
    username: &str,
    password: &str,
    folder: &str,
    uidvalidity: u32,
    uid: u32,
    seen: bool,
) -> Result<(), String> {
    let mut session = login_session(host, port, security, username, password)?;
    let mailbox = session
        .select(folder)
        .map_err(|e| format!("Failed to open {}: {}", folder, e))?;
    if mailbox.uid_validity.unwrap_or(0) != uidvalidity {
        let _ = session.logout();
        return Err("The folder was rebuilt on the server. Check for mail, then try again.".to_string());
    }
    let change = if seen { "+FLAGS (\\Seen)" } else { "-FLAGS (\\Seen)" };
    session
        .uid_store(uid.to_string(), change)
        .map_err(|e| format!("Failed to set the read flag: {}", e))?;
    let _ = session.logout();
    Ok(())
}

/// Where a message is moved to. Archive, trash and spam go to the folder the server marks with that role. A folder is one
/// the owner chose from the folders the server lists.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MoveTarget {
    Archive,
    Trash,
    Spam,
    Folder { name: String },
}

/// The folder a move goes to, from the folders the server lists. A role the server does not mark is an error, and no folder
/// is guessed. Archive falls back to All Mail, the folder Gmail marks with that role, because Gmail has no Archive folder.
pub fn destination_for(folders: &[Folder], target: &MoveTarget, from: &str) -> Result<Folder, String> {
    let (found, missing) = match target {
        MoveTarget::Archive => (
            find_role(folders, "Archive").or_else(|| find_role(folders, "All")),
            "This account has no Archive folder on the server. Choose a folder instead.",
        ),
        MoveTarget::Trash => (
            find_role(folders, "Trash"),
            "This account has no Trash folder on the server. Choose a folder instead.",
        ),
        MoveTarget::Spam => (
            find_role(folders, "Junk"),
            "This account has no Spam folder on the server. Choose a folder instead.",
        ),
        MoveTarget::Folder { name } => (folders.iter().find(|folder| &folder.name == name), "That folder is not on the server."),
    };
    let folder = found.ok_or_else(|| missing.to_string())?;
    if folder.name == from {
        return Err("The message is already in that folder.".to_string());
    }
    Ok(folder.clone())
}

fn find_role<'a>(folders: &'a [Folder], role: &str) -> Option<&'a Folder> {
    folders.iter().find(|folder| folder.special_use == role)
}

/// How a message leaves its folder. MOVE does it in one step. Without MOVE, the one UID is copied, flagged \Deleted and
/// expunged, which needs UIDPLUS. A plain EXPUNGE is never sent, because it would also remove every other message in the
/// folder that is flagged \Deleted.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MoveWay {
    Move,
    CopyAndExpunge,
}

/// The way to move on a server with these extensions, or None when it has neither.
pub fn move_way(has_move: bool, has_uidplus: bool) -> Option<MoveWay> {
    if has_move {
        Some(MoveWay::Move)
    } else if has_uidplus {
        Some(MoveWay::CopyAndExpunge)
    } else {
        None
    }
}

// The imap crate quotes a mailbox name in MOVE and SELECT, but not in COPY, so COPY is given a quoted name here.
fn quoted_mailbox(name: &str) -> Result<String, String> {
    if name.contains(['\r', '\n']) {
        return Err("A folder name cannot contain a line break.".to_string());
    }
    Ok(format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\"")))
}

/// Moves one message on the server, from the folder it lives in. Only that copy moves. Nothing is changed when the
/// destination is missing, when the server cannot move, or when the folder was rebuilt since the message was stored.
/// Returns the name of the folder the message went to.
pub fn move_on_server(
    host: &str,
    port: u16,
    security: &str,
    username: &str,
    password: &str,
    folder: &str,
    uidvalidity: u32,
    uid: u32,
    target: &MoveTarget,
) -> Result<String, String> {
    let mut session = login_session(host, port, security, username, password)?;
    let moved = move_in_session(&mut session, folder, uidvalidity, uid, target);
    let _ = session.logout();
    moved
}

// The move itself, on a session that is logged in. It is kept apart so that the commands it sends can be checked in tests.
fn move_in_session<T: Read + Write>(
    session: &mut imap::Session<T>,
    folder: &str,
    uidvalidity: u32,
    uid: u32,
    target: &MoveTarget,
) -> Result<String, String> {
    let folders = list_folders_in(session)?;
    let destination = destination_for(&folders, target, folder)?;
    let capabilities = session
        .capabilities()
        .map_err(|e| format!("Failed to read the server's features: {}", e))?;
    let way = move_way(capabilities.has_str("MOVE"), capabilities.has_str("UIDPLUS")).ok_or_else(|| {
        "This server cannot move a message without MOVE or UIDPLUS. Nothing was changed.".to_string()
    })?;
    let mailbox = session
        .select(folder)
        .map_err(|e| format!("Failed to open {}: {}", folder, e))?;
    if mailbox.uid_validity.unwrap_or(0) != uidvalidity {
        return Err("The folder was rebuilt on the server. Check for mail, then try again.".to_string());
    }
    let uid_set = uid.to_string();
    match way {
        MoveWay::Move => session
            .uid_mv(&uid_set, &destination.name)
            .map_err(|e| format!("Failed to move the message: {}", e))?,
        MoveWay::CopyAndExpunge => {
            session
                .uid_copy(&uid_set, quoted_mailbox(&destination.name)?)
                .map_err(|e| format!("Failed to copy the message. Nothing was removed: {}", e))?;
            let partly = format!(
                "The message was copied to {} but not removed from {}, so it may be in both",
                destination.name, folder
            );
            session
                .uid_store(&uid_set, "+FLAGS (\\Deleted)")
                .map_err(|e| format!("{}: {}", partly, e))?;
            session
                .uid_expunge(&uid_set)
                .map_err(|e| format!("{}: {}", partly, e))?;
        }
    }
    Ok(destination.name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn related(kind: &str, disposition: &str) -> String {
        let raw = format!("From: sam@example.org\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=b\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n<img src=\"cid:logo@example.org\"><img src='CID:logo%40example.org'>\r\n--b\r\nContent-Type: image/{kind}\r\nContent-ID: <logo@example.org>\r\nContent-Disposition: {disposition}; filename=logo.png\r\nContent-Transfer-Encoding: base64\r\n\r\naGVsbG8=\r\n--b--\r\n");
        parse_stored(raw.as_bytes()).unwrap().body_html
    }

    #[test]
    fn embeds_related_raster_images_without_attachments_or_svg() {
        assert_eq!(related("png", "inline").matches("data:image/png;base64,aGVsbG8=").count(), 2);
        assert!(!related("svg+xml", "inline").contains("base64"));
        assert!(!related("jpeg", "attachment").contains("base64"));
    }

    const HTML_MAIL: &[u8] = b"From: Ana <ana@example.org>\r\nTo: me@example.org\r\nSubject: Lunch\r\nMessage-ID: <1@example.org>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"b1\"\r\n\r\n--b1\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlain text version\r\n--b1\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p><b>Bold</b> version</p>\r\n--b1--\r\n";

    #[test]
    fn keeps_both_the_text_and_the_html_part() {
        let mail = parse_stored(HTML_MAIL).expect("a mail");
        assert_eq!(mail.body_text.trim(), "Plain text version");
        assert!(mail.body_html.contains("<b>Bold</b>"));
        assert_eq!(mail.from_address, "ana@example.org");
        assert_eq!(mail.subject, "Lunch");
    }

    #[test]
    fn plain_mail_has_no_html() {
        let raw = b"From: a@example.org\r\nSubject: Hi\r\n\r\nJust text\r\n";
        let mail = parse_stored(raw).expect("a mail");
        assert_eq!(mail.body_html, "");
        assert!(mail.body_text.contains("Just text"));
    }

    #[test]
    fn an_html_attachment_is_not_the_body() {
        let raw = b"From: a@example.org\r\nSubject: File\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"m1\"\r\n\r\n--m1\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSee the attachment\r\n--m1\r\nContent-Type: text/html; name=\"page.html\"\r\nContent-Disposition: attachment; filename=\"page.html\"\r\n\r\n<p>Attached</p>\r\n--m1--\r\n";
        let mail = parse_stored(raw).expect("a mail");
        assert_eq!(mail.body_html, "");
        assert!(mail.body_text.contains("See the attachment"));
    }

    #[test]
    fn html_only_mail_keeps_its_html() {
        let raw = b"From: a@example.org\r\nSubject: Only HTML\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Only <i>HTML</i></p>\r\n";
        let mail = parse_stored(raw).expect("a mail");
        assert!(mail.body_html.contains("<i>HTML</i>"));
    }

    fn account_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'smtp.example.org', 587, 'starttls')",
            [],
        )
        .unwrap();
        conn
    }

    fn pulled(folder: &str, uidvalidity: u32, recent: Vec<(u32, bool)>, fresh: Vec<(u32, bool, StoredMail)>) -> Pulled {
        Pulled {
            folder: folder.to_string(),
            uidvalidity,
            recent,
            fresh,
        }
    }

    #[test]
    fn a_known_message_keeps_its_text_and_takes_the_read_state_from_the_server() {
        let mut conn = account_db();
        let text = parse_stored(b"From: a@example.org\r\nSubject: Hi\r\nMessage-ID: <a@example.org>\r\n\r\nJust text\r\n").unwrap();
        store_pulls(&mut conn, 1, &[pulled("INBOX", 7, vec![], vec![(1, false, text)])]).unwrap();
        // The server now says the message is read. The stored text stays, and only the read state changes.
        store_pulls(&mut conn, 1, &[pulled("INBOX", 7, vec![(1, true)], vec![])]).unwrap();
        let (body_text, seen): (String, i64) = conn
            .query_row("SELECT body_text, seen FROM inbox_messages WHERE uid = 1", [], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap();
        assert!(body_text.contains("Just text"));
        assert_eq!(seen, 1);
    }

    #[test]
    fn the_first_check_of_a_folder_does_not_count_its_messages_as_new() {
        let mut conn = account_db();
        let first = parse_stored(b"From: a@example.org\r\nSubject: One\r\nMessage-ID: <1@example.org>\r\n\r\nOne\r\n").unwrap();
        let second = parse_stored(b"From: a@example.org\r\nSubject: Two\r\nMessage-ID: <2@example.org>\r\n\r\nTwo\r\n").unwrap();
        let history = pulled("Archive", 3, vec![], vec![(1, false, first)]);
        assert_eq!(store_pulls(&mut conn, 1, &[history]).unwrap(), 0);
        let arrival = pulled("Archive", 3, vec![(1, false)], vec![(2, false, second)]);
        assert_eq!(store_pulls(&mut conn, 1, &[arrival]).unwrap(), 1);
    }

    #[test]
    fn a_copy_of_a_message_in_another_folder_is_stored_once() {
        let mut conn = account_db();
        let mail = parse_stored(b"From: a@example.org\r\nSubject: Copy\r\nMessage-ID: <c@example.org>\r\n\r\nSame mail\r\n").unwrap();
        let inbox = pulled("INBOX", 1, vec![], vec![(5, false, mail.clone())]);
        let all_mail = pulled("[Gmail]/All Mail", 2, vec![], vec![(9, false, mail)]);
        store_pulls(&mut conn, 1, &[inbox, all_mail]).unwrap();
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM inbox_messages", [], |row| row.get(0)).unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn a_copy_in_another_folder_is_remembered_so_it_is_not_fetched_again() {
        let mut conn = account_db();
        let mail = parse_stored(b"From: a@example.org\r\nSubject: Copy\r\nMessage-ID: <c@example.org>\r\n\r\nSame mail\r\n").unwrap();
        let inbox = pulled("INBOX", 1, vec![], vec![(5, false, mail.clone())]);
        let all_mail = pulled("[Gmail]/All Mail", 2, vec![], vec![(9, false, mail)]);
        store_pulls(&mut conn, 1, &[inbox, all_mail]).unwrap();
        // The copy is not stored twice, but the check must still know its UID. Otherwise the next check downloads it again.
        assert!(stored_uids(&conn, 1, "[Gmail]/All Mail").unwrap().contains(&(2, 9)));
    }

    #[test]
    fn a_rebuilt_folder_gets_its_stored_messages_under_the_new_uids() {
        let mut conn = account_db();
        let mail = parse_stored(b"From: a@example.org\r\nSubject: Again\r\nMessage-ID: <r@example.org>\r\n\r\nText\r\n").unwrap();
        store_pulls(&mut conn, 1, &[pulled("INBOX", 7, vec![], vec![(10, false, mail.clone())])]).unwrap();
        // The server rebuilt INBOX, so the same message has a new UIDVALIDITY and UID. The stored row must follow it, or
        // the server's read flags never reach it again.
        store_pulls(&mut conn, 1, &[pulled("INBOX", 8, vec![(3, true)], vec![(3, true, mail)])]).unwrap();
        let rows: Vec<(u32, u32, i64)> = conn
            .prepare("SELECT uidvalidity, uid, seen FROM inbox_messages")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(rows, vec![(8, 3, 1)]);
    }

    #[test]
    fn special_use_is_read_from_the_folder_attributes() {
        assert_eq!(special_use_of(&["\\HasNoChildren", "\\Sent"]), "Sent");
        assert_eq!(special_use_of(&["\\all"]), "All");
        assert_eq!(special_use_of(&["\\HasChildren"]), "");
    }

    // --- Categories ---

    // A small raw message from one sender with the given extra header lines. Each extra line ends with a line break.
    fn raw(from: &str, extra_headers: &str) -> Vec<u8> {
        format!("From: {from}\r\nSubject: Test\r\n{extra_headers}\r\nBody text\r\n").into_bytes()
    }

    fn category_of(from: &str, extra_headers: &str) -> String {
        parse_stored(&raw(from, extra_headers)).expect("a mail").category
    }

    // The domains of the social rule, written out here so that this test is not just the constant read back.
    const SOCIAL: [&str; 11] = [
        "facebookmail.com",
        "facebook.com",
        "linkedin.com",
        "twitter.com",
        "x.com",
        "instagram.com",
        "pinterest.com",
        "reddit.com",
        "tiktok.com",
        "youtube.com",
        "meetup.com",
    ];

    #[test]
    fn mail_from_a_social_site_or_a_subdomain_of_it_is_social() {
        for domain in SOCIAL {
            assert_eq!(category_of(&format!("Site <notify@{domain}>"), ""), "social", "{domain}");
            assert_eq!(category_of(&format!("notify@mail.{domain}"), ""), "social", "mail.{domain}");
        }
        assert_eq!(category_of("Site <notify@e.mail.facebookmail.com>", ""), "social");
        // The case of the address does not matter.
        assert_eq!(category_of("NOTIFY@LinkedIn.COM", ""), "social");
    }

    #[test]
    fn a_domain_that_only_ends_in_the_same_letters_is_not_social() {
        // box.com ends in the letters of x.com but is a different domain.
        for sender in [
            "files@box.com",
            "a@notlinkedin.com",
            "a@fakefacebook.com",
            "a@linkedin.com.example.org",
            "a@x.com.example.net",
            "a@example.org",
        ] {
            assert_eq!(category_of(sender, ""), "primary", "{sender}");
        }
    }

    #[test]
    fn the_social_rule_comes_before_the_list_rules() {
        let headers = "List-Id: <updates.example.org>\r\nList-Unsubscribe: <mailto:u@example.org>\r\n";
        assert_eq!(category_of("notify@youtube.com", headers), "social");
    }

    #[test]
    fn a_list_id_or_a_list_precedence_makes_a_newsletter() {
        assert_eq!(category_of("news@example.org", "List-Id: <weekly.example.org>\r\n"), "newsletters");
        assert_eq!(category_of("news@example.org", "list-id: Weekly <weekly.example.org>\r\n"), "newsletters");
        assert_eq!(category_of("news@example.org", "Precedence: list\r\n"), "newsletters");
        assert_eq!(category_of("news@example.org", "Precedence:  LIST \r\n"), "newsletters");
    }

    #[test]
    fn an_unsubscribe_header_or_a_bulk_precedence_makes_a_promotion() {
        assert_eq!(category_of("shop@example.org", "List-Unsubscribe: <mailto:u@example.org>\r\n"), "promotions");
        assert_eq!(category_of("shop@example.org", "Precedence: bulk\r\n"), "promotions");
        assert_eq!(category_of("shop@example.org", "Precedence: Bulk\r\n"), "promotions");
    }

    #[test]
    fn the_newsletter_rule_comes_before_the_promotion_rule() {
        let both = "List-Id: <weekly.example.org>\r\nList-Unsubscribe: <mailto:u@example.org>\r\n";
        assert_eq!(category_of("news@example.org", both), "newsletters");
        assert_eq!(category_of("news@example.org", "Precedence: bulk\r\nList-Id: <weekly.example.org>\r\n"), "newsletters");
    }

    #[test]
    fn anything_else_is_primary() {
        assert_eq!(category_of("friend@example.org", ""), "primary");
        assert_eq!(category_of("friend@example.org", "Precedence: junk\r\n"), "primary");
        // A header with nothing in it says nothing about a list.
        assert_eq!(category_of("friend@example.org", "List-Id:\r\n"), "primary");
        // A message with no sender at all is not social.
        let no_sender = parse_stored(b"Subject: Test\r\n\r\nBody\r\n").expect("a mail");
        assert_eq!(no_sender.category, "primary");
    }

    // --- References and In-Reply-To ---

    #[test]
    fn references_are_stored_as_bare_ids_oldest_first() {
        let mail = parse_stored(&raw(
            "ana@example.org",
            "Message-ID: <c@example.org>\r\nIn-Reply-To: <b@example.org>\r\nReferences: <a@example.org>\r\n <b@example.org>\r\n",
        ))
        .expect("a mail");
        assert_eq!(mail.message_id, "c@example.org");
        assert_eq!(mail.in_reply_to, "b@example.org");
        assert_eq!(mail.references, "a@example.org b@example.org");
    }

    #[test]
    fn a_message_without_references_stores_none() {
        let mail = parse_stored(&raw("ana@example.org", "")).expect("a mail");
        assert_eq!(mail.references, "");
        assert_eq!(mail.in_reply_to, "");
    }

    #[test]
    fn an_in_reply_to_with_several_ids_keeps_them_all() {
        let mail = parse_stored(&raw("ana@example.org", "In-Reply-To: <a@example.org> <b@example.org>\r\n")).expect("a mail");
        assert_eq!(mail.in_reply_to, "a@example.org b@example.org");
    }

    #[test]
    fn a_very_long_chain_of_references_keeps_only_the_newest_fifty() {
        let ids: Vec<String> = (0..80).map(|i| format!("<m{i}@example.org>")).collect();
        let mail = parse_stored(&raw("ana@example.org", &format!("References: {}\r\n", ids.join(" ")))).expect("a mail");
        let kept: Vec<&str> = mail.references.split(' ').collect();
        assert_eq!(kept.len(), 50);
        assert_eq!(kept[0], "m30@example.org");
        assert_eq!(kept[49], "m79@example.org");
    }

    // --- What is stored ---

    #[test]
    fn storing_a_message_keeps_its_references_and_its_category() {
        let mut conn = account_db();
        let raw_mail = raw(
            "Shop <shop@example.org>",
            "Message-ID: <p@example.org>\r\nIn-Reply-To: <o@example.org>\r\nReferences: <n@example.org> <o@example.org>\r\nList-Unsubscribe: <mailto:u@example.org>\r\n",
        );
        let mail = parse_stored(&raw_mail).unwrap();
        store_pulls(&mut conn, 1, &[pulled("INBOX", 1, vec![], vec![(4, false, mail)])]).unwrap();
        let (in_reply_to, references, category, starred): (String, String, String, i64) = conn
            .query_row(
                "SELECT in_reply_to, references_header, category, starred FROM inbox_messages WHERE uid = 4",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(in_reply_to, "o@example.org");
        assert_eq!(references, "n@example.org o@example.org");
        assert_eq!(category, "promotions");
        assert_eq!(starred, 0);
    }

    #[test]
    fn a_check_never_clears_a_star() {
        let mut conn = account_db();
        let mail = parse_stored(&raw("ana@example.org", "Message-ID: <s@example.org>\r\n")).unwrap();
        store_pulls(&mut conn, 1, &[pulled("INBOX", 7, vec![], vec![(1, false, mail.clone())])]).unwrap();
        crate::db::set_starred(&conn, 1, true).unwrap();
        let starred = |conn: &Connection| -> i64 { conn.query_row("SELECT starred FROM inbox_messages", [], |row| row.get(0)).unwrap() };
        // The server now says the message is read. The read state follows it, and the star stays.
        store_pulls(&mut conn, 1, &[pulled("INBOX", 7, vec![(1, true)], vec![])]).unwrap();
        assert_eq!(starred(&conn), 1);
        // The server rebuilds the folder, so the message has a new UID. The star stays then too.
        store_pulls(&mut conn, 1, &[pulled("INBOX", 8, vec![(3, true)], vec![(3, true, mail)])]).unwrap();
        assert_eq!(starred(&conn), 1);
    }
}

#[cfg(test)]
mod move_tests {
    use super::*;
    use crate::test_support::ScriptedImap;
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    type Commands = Arc<Mutex<Vec<String>>>;

    const FOLDERS: [(&str, &str); 4] = [("INBOX", ""), ("Archive", "Archive"), ("Trash", "Trash"), ("Spam", "Junk")];

    // A session logged in to a scripted server. The server lists `folders`, and the folder it selects reports `uid_validity`.
    fn logged_in(capabilities: &[&str], folders: &[(&str, &str)], uid_validity: u32) -> (imap::Session<ScriptedImap>, Commands) {
        let (server, commands) = ScriptedImap::new(capabilities, folders, uid_validity);
        let session = imap::Client::new(server).login("me@example.org", "secret").map_err(|(e, _)| e).unwrap();
        (session, commands)
    }

    fn sent(commands: &Commands) -> Vec<String> {
        commands.lock().unwrap().clone()
    }

    #[test]
    fn old_mail_recovery_is_read_only_and_checks_folder_and_original_body() {
        let (mut session, commands) = logged_in(&[], &FOLDERS, 7);
        let original = "<img src=\"cid:logo\">";
        assert!(restore_in_session(&mut session, "INBOX", 1, 5, original).is_err());
        assert!(!sent(&commands).iter().any(|c| c.starts_with("UID")));
        assert!(restore_in_session(&mut session, "INBOX", 7, 5, "unrelated").is_err());
        assert!(restore_in_session(&mut session, "INBOX", 7, 6, original).is_err());
        let html = restore_in_session(&mut session, "INBOX", 7, 5, original).unwrap();
        assert!(html.contains("data:image/png;base64,aGVsbG8="));
        let history = sent(&commands);
        assert!(history.contains(&"EXAMINE \"INBOX\"".to_string()));
        assert!(history.contains(&"UID FETCH 5 (UID BODY.PEEK[])".to_string()));
        assert!(!history.iter().any(|c| c.starts_with("SELECT") || c.contains("STORE")));
    }

    fn folder(name: &str, special_use: &str) -> Folder {
        Folder { name: name.to_string(), special_use: special_use.to_string() }
    }

    #[test]
    fn with_move_the_copy_moves_in_one_command_and_nothing_is_expunged() {
        let (mut session, commands) = logged_in(&["IMAP4rev1", "MOVE", "UIDPLUS"], &FOLDERS, 7);
        assert_eq!(move_in_session(&mut session, "INBOX", 7, 5, &MoveTarget::Archive), Ok("Archive".to_string()));
        let sent = sent(&commands);
        assert!(sent.contains(&"SELECT \"INBOX\"".to_string()), "{sent:?}");
        assert!(sent.contains(&"UID MOVE 5 \"Archive\"".to_string()), "{sent:?}");
        assert!(!sent.iter().any(|c| c.starts_with("UID COPY") || c.starts_with("UID STORE") || c.starts_with("UID EXPUNGE") || c == "EXPUNGE"), "{sent:?}");
        assert!(!sent.iter().any(|c| c.starts_with("EXAMINE")), "{sent:?}");
    }

    #[test]
    fn without_move_one_copy_is_copied_flagged_and_expunged_and_no_other_message_is() {
        let (mut session, commands) = logged_in(&["IMAP4rev1", "UIDPLUS"], &FOLDERS, 7);
        move_in_session(&mut session, "INBOX", 7, 5, &MoveTarget::Archive).unwrap();
        let sent = sent(&commands);
        let steps: Vec<&str> = sent.iter().map(String::as_str).filter(|c| c.starts_with("UID ")).collect();
        assert_eq!(steps, ["UID COPY 5 \"Archive\"", "UID STORE 5 +FLAGS (\\Deleted)", "UID EXPUNGE 5"]);
        assert!(!sent.iter().any(|c| c == "EXPUNGE"), "{sent:?}");
    }

    #[test]
    fn a_server_with_neither_move_nor_uidplus_is_refused_before_anything_is_selected() {
        let (mut session, commands) = logged_in(&["IMAP4rev1"], &FOLDERS, 7);
        let error = move_in_session(&mut session, "INBOX", 7, 5, &MoveTarget::Archive).unwrap_err();
        assert!(error.contains("MOVE or UIDPLUS"), "{error}");
        assert!(!sent(&commands).iter().any(|c| c.starts_with("SELECT") || c.starts_with("UID ")));
    }

    #[test]
    fn a_folder_rebuilt_since_the_message_was_stored_is_not_changed() {
        let (mut session, commands) = logged_in(&["IMAP4rev1", "MOVE"], &FOLDERS, 9);
        let error = move_in_session(&mut session, "INBOX", 7, 5, &MoveTarget::Archive).unwrap_err();
        assert!(error.contains("rebuilt"), "{error}");
        assert!(!sent(&commands).iter().any(|c| c.starts_with("UID ")));
    }

    #[test]
    fn a_missing_archive_folder_is_refused_and_nothing_is_selected() {
        let (mut session, commands) = logged_in(&["IMAP4rev1", "MOVE"], &[("INBOX", ""), ("Trash", "Trash")], 7);
        let error = move_in_session(&mut session, "INBOX", 7, 5, &MoveTarget::Archive).unwrap_err();
        assert!(error.contains("no Archive folder"), "{error}");
        assert!(!sent(&commands).iter().any(|c| c.starts_with("SELECT") || c.starts_with("UID ")));
    }

    #[test]
    fn archive_uses_all_mail_when_there_is_no_archive_folder() {
        let folders = vec![folder("INBOX", ""), folder("[Gmail]/All Mail", "All"), folder("Spam", "Junk")];
        assert_eq!(destination_for(&folders, &MoveTarget::Archive, "INBOX").unwrap().name, "[Gmail]/All Mail");
        assert_eq!(destination_for(&folders, &MoveTarget::Spam, "INBOX").unwrap().name, "Spam");
    }

    #[test]
    fn a_folder_is_chosen_by_its_exact_name_and_a_message_stays_out_of_its_own_folder() {
        let folders = vec![folder("INBOX", ""), folder("Projects", "")];
        let projects = MoveTarget::Folder { name: "Projects".to_string() };
        assert_eq!(destination_for(&folders, &projects, "INBOX").unwrap().name, "Projects");
        assert!(destination_for(&folders, &projects, "Projects").unwrap_err().contains("already"));
        let wrong_case = MoveTarget::Folder { name: "projects".to_string() };
        assert!(destination_for(&folders, &wrong_case, "INBOX").is_err());
    }

    #[test]
    fn move_is_used_when_the_server_offers_it_and_uid_expunge_otherwise() {
        assert_eq!(move_way(true, true), Some(MoveWay::Move));
        assert_eq!(move_way(true, false), Some(MoveWay::Move));
        assert_eq!(move_way(false, true), Some(MoveWay::CopyAndExpunge));
        assert_eq!(move_way(false, false), None);
    }

    #[test]
    fn a_copy_destination_is_quoted_and_a_line_break_is_refused() {
        assert_eq!(quoted_mailbox("Sent Items").unwrap(), "\"Sent Items\"");
        assert_eq!(quoted_mailbox("A \"B\" \\ C").unwrap(), "\"A \\\"B\\\" \\\\ C\"");
        assert!(quoted_mailbox("A\r\nB").is_err());
    }

    #[test]
    fn a_target_arrives_from_the_app_as_a_kind_and_a_folder_name() {
        let picked: MoveTarget = serde_json::from_value(json!({ "kind": "folder", "name": "Projects" })).unwrap();
        assert_eq!(picked, MoveTarget::Folder { name: "Projects".to_string() });
        let archive: MoveTarget = serde_json::from_value(json!({ "kind": "archive" })).unwrap();
        assert_eq!(archive, MoveTarget::Archive);
    }
}
