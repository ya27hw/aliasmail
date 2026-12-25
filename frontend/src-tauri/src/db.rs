use rusqlite::{params, Connection, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use crate::crypto::SecretBox;

pub const DEFAULT_SL_BASE: &str = "https://app.simplelogin.io";

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Settings {
    pub sl_base_url: String,
    pub sl_api_key_set: bool,
    pub default_account_id: Option<i64>,
    pub preferences: serde_json::Value,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub tls: String,
    pub username: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImapConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub login: String,
    pub username: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TestResult {
    pub kind: String,
    pub ok: bool,
    pub detail: String,
    pub at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Account {
    pub id: i64,
    pub email: String,
    pub from_name: String,
    pub is_default: bool,
    pub smtp: SmtpConfig,
    pub imap: ImapConfig,
    pub smtp_password_set: bool,
    pub imap_password_set: bool,
    pub last_test: Option<TestResult>,
    pub imap_last_checked: String,
    pub imap_last_error: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AccountBody {
    pub email: String,
    pub from_name: String,
    pub smtp: SmtpConfig,
    pub imap: ImapConfig,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Alias {
    pub sl_alias_id: i64,
    pub email: String,
    pub enabled: bool,
    pub synced_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Recipient {
    pub kind: String,
    pub name: String,
    pub email: String,
    pub reverse_alias_address: String,
    pub error: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SendRecord {
    pub id: i64,
    pub created_at: String,
    pub sl_alias_id: i64,
    pub alias_email: Option<String>,
    pub subject: String,
    pub body: String,
    pub status: String,
    pub error: String,
    pub insecure: bool,
    pub account_id: Option<i64>,
    pub from_address: String,
    pub message_id: String,
    pub recipients: Vec<Recipient>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ReplyingTo {
    pub send_id: i64,
    pub subject: String,
    pub created_at: String,
    pub sl_alias_id: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MailRow {
    pub id: i64,
    pub account_id: i64,
    pub account_email: String,
    // The folder on the server the message was read from, as the server names it.
    pub folder: String,
    pub from_name: String,
    pub from_address: String,
    pub subject: String,
    pub date: String,
    pub received_at: String,
    pub seen: bool,
    pub snippet: String,
    pub replying_to: Option<ReplyingTo>,
    // Kept on this computer only. The mail server is never told.
    pub starred: bool,
    // "primary", "social", "promotions" or "newsletters", worked out from the headers when the message was stored.
    // Mail stored before categories existed reads as "primary".
    pub category: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MailMessage {
    #[serde(flatten)]
    pub row: MailRow,
    pub to_header: String,
    pub body_text: String,
    pub body_html: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Resolved {
    pub address: String,
    pub reverse_alias_address: String,
    pub reused: bool,
}

/// One enabled alias offered for a recipient. `reason` is "to_recipient" (this alias has written to this address
/// before), "most_used" (it has written to others), "default" (nothing was sent yet, so this is the first enabled alias)
/// or "" (an alias that has never been used, listed after the others).
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct AliasSuggestion {
    // Only the latest usable successful To match carries the paired account.
    #[serde(default)]
    pub last_account_id: Option<i64>,
    pub sl_alias_id: i64,
    pub email: String,
    pub enabled: bool,
    pub uses: i64,
    pub last_used: String,
    pub reason: String,
}

/// A message being written, kept in this app's database only. It never goes to the mail server.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Draft {
    pub id: i64,
    pub updated_at: String,
    pub account_id: Option<i64>,
    pub alias_id: Option<i64>,
    // The address text as it was typed. The columns are plain text, so no list is kept.
    pub to: String,
    pub cc: String,
    pub bcc: String,
    pub subject: String,
    pub body_text: String,
    pub body_html: String,
}

/// What the compose window sends to save a draft. No id inserts a draft. An id updates that draft.
#[derive(Debug, Deserialize, Clone, Default)]
pub struct DraftInput {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub account_id: Option<i64>,
    #[serde(default)]
    pub alias_id: Option<i64>,
    #[serde(default)]
    pub to: String,
    #[serde(default)]
    pub cc: String,
    #[serde(default)]
    pub bcc: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub body_text: String,
    #[serde(default)]
    pub body_html: String,
}

/// One message in a conversation. `kind` is "received" (`id` is an inbox message id) or "sent" (`id` is a send id).
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct ThreadItem {
    pub kind: String,
    pub id: i64,
    pub date: String,
    pub from: String,
    pub subject: String,
    pub snippet: String,
    // Only received messages have a read state. A sent message is always false.
    pub seen: bool,
    // True for the message the thread was asked for.
    pub current: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct StorageUsage {
    pub database_bytes: i64,
    pub messages: i64,
    pub drafts: i64,
}

pub struct AppState {
    pub conn: Mutex<Connection>,
    // Held for each check and each read-flag change, so checks never overlap and a check cannot write over a read flag
    // set in the middle of it. It is always taken before the database lock, never after.
    pub check_lock: Mutex<()>,
    pub secret_box: SecretBox,
    pub db_path: PathBuf,
}

/// Where app.db lives: SCM_DATA_DIR when it is set, otherwise the app's own data folder.
pub fn resolve_db_path(app_data_dir: &Path, env_dir: Option<String>) -> PathBuf {
    match env_dir.filter(|value| !value.trim().is_empty()) {
        Some(dir) => PathBuf::from(dir).join("app.db"),
        None => app_data_dir.join("app.db"),
    }
}

pub fn open_connection(path: &Path) -> Result<Connection> {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = Connection::open(path)?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn init_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS secrets (
            key    TEXT PRIMARY KEY,
            sealed TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS accounts (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
            from_name     TEXT NOT NULL DEFAULT '',
            is_default    INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
            smtp_host     TEXT NOT NULL,
            smtp_port     INTEGER NOT NULL,
            smtp_tls      TEXT NOT NULL CHECK (smtp_tls IN ('starttls', 'ssl', 'none')),
            smtp_username TEXT NOT NULL DEFAULT '',
            imap_enabled  INTEGER NOT NULL DEFAULT 0 CHECK (imap_enabled IN (0, 1)),
            imap_host     TEXT NOT NULL DEFAULT '',
            imap_port     INTEGER NOT NULL DEFAULT 993,
            imap_security TEXT NOT NULL DEFAULT 'ssl' CHECK (imap_security IN ('ssl', 'starttls', 'none')),
            imap_login    TEXT NOT NULL DEFAULT 'same' CHECK (imap_login IN ('same', 'own')),
            imap_username TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS imap_state (
            account_id   INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
            uidvalidity  INTEGER NOT NULL DEFAULT 0,
            last_uid     INTEGER NOT NULL DEFAULT 0,
            last_checked TEXT NOT NULL DEFAULT '',
            last_error   TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS inbox_messages (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            folder            TEXT NOT NULL DEFAULT 'INBOX',
            uidvalidity       INTEGER NOT NULL,
            uid               INTEGER NOT NULL,
            message_id        TEXT NOT NULL DEFAULT '',
            in_reply_to       TEXT NOT NULL DEFAULT '',
            references_header TEXT NOT NULL DEFAULT '',
            from_name         TEXT NOT NULL DEFAULT '',
            from_address      TEXT NOT NULL DEFAULT '',
            to_header         TEXT NOT NULL DEFAULT '',
            subject           TEXT NOT NULL DEFAULT '',
            date_header       TEXT NOT NULL DEFAULT '',
            received_at       TEXT NOT NULL,
            body_text         TEXT NOT NULL DEFAULT '',
            body_html         TEXT NOT NULL DEFAULT '',
            seen              INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1)),
            starred           INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1)),
            category          TEXT NOT NULL DEFAULT 'primary',
            UNIQUE (account_id, folder, uidvalidity, uid)
        );
        CREATE TABLE IF NOT EXISTS imap_folders (
            account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            name       TEXT NOT NULL,
            PRIMARY KEY (account_id, name)
        );
        CREATE TABLE IF NOT EXISTS inbox_copies (
            account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            folder      TEXT NOT NULL,
            uidvalidity INTEGER NOT NULL,
            uid         INTEGER NOT NULL,
            PRIMARY KEY (account_id, folder, uidvalidity, uid)
        );
        CREATE TABLE IF NOT EXISTS aliases (
            sl_alias_id INTEGER PRIMARY KEY,
            email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
            enabled     INTEGER NOT NULL DEFAULT 1,
            synced_at   TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS alias_mailboxes (
            sl_alias_id INTEGER NOT NULL REFERENCES aliases(sl_alias_id) ON DELETE CASCADE,
            email       TEXT NOT NULL COLLATE NOCASE,
            PRIMARY KEY (sl_alias_id, email)
        );
        CREATE TABLE IF NOT EXISTS people (
            id   INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS person_emails (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
            email     TEXT NOT NULL UNIQUE COLLATE NOCASE
        );
        CREATE TABLE IF NOT EXISTS contact_links (
            person_email_id       INTEGER NOT NULL REFERENCES person_emails(id) ON DELETE CASCADE,
            sl_alias_id           INTEGER NOT NULL REFERENCES aliases(sl_alias_id) ON DELETE CASCADE,
            sl_contact_id         INTEGER NOT NULL,
            reverse_alias_address TEXT NOT NULL,
            existed               INTEGER NOT NULL DEFAULT 0 CHECK (existed IN (0, 1)),
            synced_at             TEXT NOT NULL,
            PRIMARY KEY (person_email_id, sl_alias_id)
        );
        CREATE TABLE IF NOT EXISTS sends (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at   TEXT NOT NULL,
            sl_alias_id  INTEGER NOT NULL REFERENCES aliases(sl_alias_id),
            subject      TEXT NOT NULL DEFAULT '',
            body         TEXT NOT NULL DEFAULT '',
            status       TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'partial', 'unknown', 'failed')),
            error        TEXT NOT NULL DEFAULT '',
            insecure     INTEGER NOT NULL DEFAULT 0 CHECK (insecure IN (0, 1)),
            account_id   INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
            from_address TEXT NOT NULL DEFAULT '',
            message_id   TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS send_recipients (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            send_id               INTEGER NOT NULL REFERENCES sends(id) ON DELETE CASCADE,
            kind                  TEXT NOT NULL CHECK (kind IN ('to', 'cc', 'bcc')),
            name                  TEXT NOT NULL DEFAULT '',
            email                 TEXT NOT NULL DEFAULT '',
            reverse_alias_address TEXT NOT NULL DEFAULT '',
            error                 TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS drafts (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            updated_at TEXT NOT NULL,
            account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
            alias_id   INTEGER,
            to_addrs   TEXT NOT NULL DEFAULT '',
            cc_addrs   TEXT NOT NULL DEFAULT '',
            bcc_addrs  TEXT NOT NULL DEFAULT '',
            subject    TEXT NOT NULL DEFAULT '',
            body_text  TEXT NOT NULL DEFAULT '',
            body_html  TEXT NOT NULL DEFAULT ''
        );",
    )?;
    // Inboxes created before HTML mail was kept get the column here. Existing rows start empty.
    let has_html = {
        let mut stmt = conn.prepare("PRAGMA table_info(inbox_messages)")?;
        let names: Vec<String> = stmt.query_map([], |row| row.get(1))?.filter_map(Result::ok).collect();
        names.iter().any(|name| name == "body_html")
    };
    if !has_html {
        conn.execute("ALTER TABLE inbox_messages ADD COLUMN body_html TEXT NOT NULL DEFAULT ''", [])?;
    }
    add_folder_column(conn)?;
    // These two run after the folder step on purpose. That step rebuilds an old inbox table from a fixed list of
    // columns, so a column added before it would be dropped. Mail stored before they existed reads as not starred and
    // "primary", because the headers that decide a category were not kept.
    add_column_if_missing(
        conn,
        "inbox_messages",
        "starred",
        "INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1))",
    )?;
    add_column_if_missing(conn, "inbox_messages", "category", "TEXT NOT NULL DEFAULT 'primary'")?;
    Ok(())
}

// Adds a column to a table that an older version of the app created without it. A new column needs a default, so
// existing rows have a value.
fn add_column_if_missing(conn: &Connection, table: &str, column: &str, definition: &str) -> Result<()> {
    let exists = {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let names: Vec<String> = stmt.query_map([], |row| row.get(1))?.filter_map(Result::ok).collect();
        names.iter().any(|name| name == column)
    };
    if !exists {
        conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"), [])?;
    }
    Ok(())
}

pub const INBOX: &str = "INBOX";

/// True for the Inbox. IMAP does not tell its name by case, so it is kept in one spelling.
pub fn is_inbox(name: &str) -> bool {
    name.eq_ignore_ascii_case(INBOX)
}

/// The folders an account checks for replies, INBOX first. Until a choice is saved, that is INBOX alone.
pub fn checked_folders(conn: &Connection, account_id: i64) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT name FROM imap_folders WHERE account_id = ?")?;
    let mut names: Vec<String> = stmt.query_map(params![account_id], |row| row.get(0))?.collect::<Result<_>>()?;
    if names.is_empty() {
        return Ok(vec![INBOX.to_string()]);
    }
    names.sort_by(|a, b| is_inbox(b).cmp(&is_inbox(a)).then_with(|| a.cmp(b)));
    Ok(names)
}

/// Checks or unchecks one folder. The first change saves INBOX as the account's choice, so the default is kept. An
/// account keeps at least one folder checked. Unchecking a folder leaves its messages in the database. They are only
/// left out of the Inbox, so checking the folder again shows them at once.
pub fn save_folder_choice(conn: &Connection, account_id: i64, name: &str, checked: bool) -> Result<(), String> {
    let name = if is_inbox(name) { INBOX } else { name };
    if name.is_empty() || name.len() > 255 || name.chars().any(char::is_control) {
        return Err("That folder name is not valid.".to_string());
    }
    let saved: i64 = conn
        .query_row("SELECT COUNT(*) FROM imap_folders WHERE account_id = ?", params![account_id], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if saved == 0 {
        conn.execute("INSERT INTO imap_folders (account_id, name) VALUES (?, ?)", params![account_id, INBOX])
            .map_err(|e| e.to_string())?;
    }
    if checked {
        conn.execute("INSERT OR IGNORE INTO imap_folders (account_id, name) VALUES (?, ?)", params![account_id, name])
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    let others: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM imap_folders WHERE account_id = ? AND name <> ?",
            params![account_id, name],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if others == 0 {
        return Err("Keep at least one folder checked.".to_string());
    }
    conn.execute("DELETE FROM imap_folders WHERE account_id = ? AND name = ?", params![account_id, name])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// Inboxes made before folders had no folder column, and every message in them came from INBOX. A UID is unique only
// within one folder, so the table is rebuilt with the folder in its unique key. SQLite cannot change a UNIQUE constraint
// in place. The rebuild runs in one savepoint, keeps every id, and keeps the AUTOINCREMENT counter, so a deleted id is
// never handed out again.
fn add_folder_column(conn: &Connection) -> Result<()> {
    let has_folder = {
        let mut stmt = conn.prepare("PRAGMA table_info(inbox_messages)")?;
        let names: Vec<String> = stmt.query_map([], |row| row.get(1))?.filter_map(Result::ok).collect();
        names.iter().any(|name| name == "folder")
    };
    if has_folder {
        return Ok(());
    }
    let counter: Option<i64> = conn
        .query_row("SELECT seq FROM sqlite_sequence WHERE name = 'inbox_messages'", [], |row| row.get(0))
        .ok();
    conn.execute_batch("SAVEPOINT folder_column;")?;
    match rebuild_inbox_with_folder(conn, counter) {
        Ok(()) => conn.execute_batch("RELEASE folder_column;"),
        Err(error) => {
            let _ = conn.execute_batch("ROLLBACK TO folder_column; RELEASE folder_column;");
            Err(error)
        }
    }
}

fn rebuild_inbox_with_folder(conn: &Connection, counter: Option<i64>) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE inbox_messages RENAME TO inbox_messages_before_folders;
        CREATE TABLE inbox_messages (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id        INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            folder            TEXT NOT NULL DEFAULT 'INBOX',
            uidvalidity       INTEGER NOT NULL,
            uid               INTEGER NOT NULL,
            message_id        TEXT NOT NULL DEFAULT '',
            in_reply_to       TEXT NOT NULL DEFAULT '',
            references_header TEXT NOT NULL DEFAULT '',
            from_name         TEXT NOT NULL DEFAULT '',
            from_address      TEXT NOT NULL DEFAULT '',
            to_header         TEXT NOT NULL DEFAULT '',
            subject           TEXT NOT NULL DEFAULT '',
            date_header       TEXT NOT NULL DEFAULT '',
            received_at       TEXT NOT NULL,
            body_text         TEXT NOT NULL DEFAULT '',
            body_html         TEXT NOT NULL DEFAULT '',
            seen              INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1)),
            UNIQUE (account_id, folder, uidvalidity, uid)
        );
        INSERT INTO inbox_messages (
            id, account_id, folder, uidvalidity, uid, message_id, in_reply_to, references_header,
            from_name, from_address, to_header, subject, date_header, received_at, body_text, body_html, seen
        )
        SELECT
            id, account_id, 'INBOX', uidvalidity, uid, message_id, in_reply_to, references_header,
            from_name, from_address, to_header, subject, date_header, received_at, body_text, body_html, seen
        FROM inbox_messages_before_folders;
        DROP TABLE inbox_messages_before_folders;",
    )?;
    if let Some(counter) = counter {
        let raised = conn.execute("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'inbox_messages'", params![counter])?;
        if raised == 0 {
            conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('inbox_messages', ?)", params![counter])?;
        }
    }
    Ok(())
}

/// Applies an edit from the Accounts page. The address, the name, the default, and the sending and receiving settings are
/// saved. Changing a connection setting (a host, port, security, login or sign-in name, or switching receiving on or off)
/// clears both saved passwords, as the legacy server does, so a password is never used with a host or login it was not
/// saved for. Ports, security values and the address are checked before anything is written, and the whole edit is
/// applied or none of it is.
pub fn apply_account_update(conn: &mut Connection, id: i64, body: &serde_json::Value) -> Result<(), String> {
    if let Some(email) = body.get("email").and_then(|v| v.as_str()) {
        if email.trim().is_empty() {
            return Err("The address cannot be empty.".to_string());
        }
    }
    if let Some(smtp) = body.get("smtp") {
        check_connection(smtp.get("port"), smtp.get("tls"), "sending")?;
    }
    if let Some(imap) = body.get("imap") {
        check_connection(imap.get("port"), imap.get("security"), "receiving")?;
        if let Some(login) = imap.get("login").and_then(|v| v.as_str()) {
            if !matches!(login, "same" | "own") {
                return Err("The receiving login must be the same as sending, or its own.".to_string());
            }
        }
    }

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if let Some(email) = body.get("email").and_then(|v| v.as_str()) {
        tx.execute("UPDATE accounts SET email = ? WHERE id = ?", params![email.trim(), id])
            .map_err(|e| {
                if e.to_string().contains("UNIQUE") {
                    "Another account already uses that address.".to_string()
                } else {
                    e.to_string()
                }
            })?;
    }
    if let Some(from_name) = body.get("from_name").and_then(|v| v.as_str()) {
        tx.execute("UPDATE accounts SET from_name = ? WHERE id = ?", params![from_name, id])
            .map_err(|e| e.to_string())?;
    }
    if body.get("is_default").and_then(|v| v.as_bool()) == Some(true) {
        tx.execute("UPDATE accounts SET is_default = 0", []).map_err(|e| e.to_string())?;
        tx.execute("UPDATE accounts SET is_default = 1 WHERE id = ?", params![id]).map_err(|e| e.to_string())?;
    }

    let mut changed = false;
    if let Some(smtp) = body.get("smtp") {
        let (host, port, tls, username): (String, i64, String, String) = tx
            .query_row(
                "SELECT smtp_host, smtp_port, smtp_tls, smtp_username FROM accounts WHERE id = ?",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| e.to_string())?;
        let new_host = text_or(smtp, "host", &host);
        let new_port = smtp.get("port").and_then(|v| v.as_i64()).unwrap_or(port);
        let new_tls = text_or(smtp, "tls", &tls);
        let new_username = text_or(smtp, "username", &username);
        changed |= !new_host.eq_ignore_ascii_case(&host) || new_port != port || new_tls != tls || new_username != username;
        tx.execute(
            "UPDATE accounts SET smtp_host = ?, smtp_port = ?, smtp_tls = ?, smtp_username = ? WHERE id = ?",
            params![new_host, new_port, new_tls, new_username, id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(imap) = body.get("imap") {
        let (enabled, host, port, security, login, username): (i64, String, i64, String, String, String) = tx
            .query_row(
                "SELECT imap_enabled, imap_host, imap_port, imap_security, imap_login, imap_username FROM accounts WHERE id = ?",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .map_err(|e| e.to_string())?;
        let new_enabled = imap.get("enabled").and_then(|v| v.as_bool()).map_or(enabled, i64::from);
        let new_host = text_or(imap, "host", &host);
        let new_port = imap.get("port").and_then(|v| v.as_i64()).unwrap_or(port);
        let new_security = text_or(imap, "security", &security);
        let new_login = text_or(imap, "login", &login);
        let new_username = text_or(imap, "username", &username);
        changed |= new_enabled != enabled
            || !new_host.eq_ignore_ascii_case(&host)
            || new_port != port
            || new_security != security
            || new_login != login
            || new_username != username;
        tx.execute(
            "UPDATE accounts SET imap_enabled = ?, imap_host = ?, imap_port = ?, imap_security = ?, imap_login = ?, imap_username = ? WHERE id = ?",
            params![new_enabled, new_host, new_port, new_security, new_login, new_username, id],
        )
        .map_err(|e| e.to_string())?;
    }
    if changed {
        tx.execute(
            "DELETE FROM secrets WHERE key IN (?, ?)",
            params![format!("account_{id}_smtp_password"), format!("account_{id}_imap_password")],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

// A port must be a real TCP port, and a security setting must be one the app knows.
fn check_connection(port: Option<&serde_json::Value>, security: Option<&serde_json::Value>, side: &str) -> Result<(), String> {
    if let Some(port) = port.and_then(|v| v.as_i64()) {
        if !(1..=65535).contains(&port) {
            return Err(format!("The {side} port must be between 1 and 65535."));
        }
    }
    if let Some(security) = security.and_then(|v| v.as_str()) {
        if !matches!(security, "ssl" | "starttls" | "none") {
            return Err(format!("The {side} security must be SSL, STARTTLS or none."));
        }
    }
    Ok(())
}

// The text a request sends for one field, or the value already saved when the request leaves the field out.
fn text_or(value: &serde_json::Value, key: &str, saved: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .map(|text| text.trim().to_string())
        .unwrap_or_else(|| saved.to_string())
}

// Preferences are small, but signatures and sender lists grow with use. Anything bigger is refused rather than stored.
const MAX_PREFERENCES_BYTES: usize = 64 * 1024;

/// The JSON text to store for a preferences object. Anything else, or anything too large, is refused.
pub fn preferences_json(value: &serde_json::Value) -> Result<String, String> {
    if !value.is_object() {
        return Err("Preferences must be an object.".to_string());
    }
    let text = serde_json::to_string(value).map_err(|e| e.to_string())?;
    if text.len() > MAX_PREFERENCES_BYTES {
        return Err("Preferences are too large.".to_string());
    }
    Ok(text)
}

pub fn get_setting_json(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?", params![key], |row| row.get(0))
        .ok()
}

pub fn set_setting_json(conn: &Connection, key: &str, val: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, val],
    )?;
    Ok(())
}

pub fn get_secret(conn: &Connection, box_crypt: &SecretBox, key: &str) -> Option<String> {
    let sealed: String = conn.query_row("SELECT sealed FROM secrets WHERE key = ?", params![key], |r| r.get(0)).ok()?;
    box_crypt.unseal(&sealed).ok()
}

pub fn put_secret(conn: &Connection, box_crypt: &SecretBox, key: &str, plaintext: &str) -> Result<()> {
    let sealed = box_crypt.seal(plaintext);
    conn.execute(
        "INSERT INTO secrets (key, sealed) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET sealed = excluded.sealed",
        params![key, sealed],
    )?;
    Ok(())
}

pub fn delete_secret(conn: &Connection, key: &str) -> Result<()> {
    conn.execute("DELETE FROM secrets WHERE key = ?", params![key])?;
    Ok(())
}

pub fn has_secret(conn: &Connection, key: &str) -> bool {
    conn.query_row("SELECT 1 FROM secrets WHERE key = ?", params![key], |_| Ok(()))
        .is_ok()
}

// --- Alias suggestions ---

/// Splits "Name <a@b.c>" into the name and the address. The address is lower case, and a bare address has no name.
pub fn split_mailbox(text: &str) -> (String, String) {
    let text = text.trim();
    if let (Some(open), Some(close)) = (text.rfind('<'), text.rfind('>')) {
        if open < close {
            let name = text[..open].trim().trim_matches('"').trim().to_string();
            let address = text[open + 1..close].trim().to_ascii_lowercase();
            return (name, address);
        }
    }
    (String::new(), text.to_ascii_lowercase())
}

// Most uses first, then the most recent use, then the lower id so that the order never changes between two calls.
fn by_use(a: &AliasSuggestion, b: &AliasSuggestion) -> std::cmp::Ordering {
    b.uses
        .cmp(&a.uses)
        .then_with(|| b.last_used.cmp(&a.last_used))
        .then_with(|| a.sl_alias_id.cmp(&b.sl_alias_id))
}

/// The enabled aliases to offer for a recipient, best first.
///
/// 1. "to_recipient": aliases that have written to this address, by how often and then how recently. `uses` counts the
///    sends that listed the address, once each.
/// 2. "most_used": aliases that have written to other people only, by how often overall.
/// 3. The rest have never been used. When no enabled alias has been used at all, the first of them by id is the
///    "default", and it is the only one with a reason. The others have an empty reason.
///
/// Every send counts, whatever its status. The desktop app records a send only after it went out.
pub fn alias_suggestions(conn: &Connection, recipient: &str) -> Result<Vec<AliasSuggestion>> {
    use rusqlite::OptionalExtension;
    let address = split_mailbox(recipient).1;
    let last: Option<(i64, i64)> = conn.query_row(
        "SELECT s.sl_alias_id, s.account_id FROM sends s
         JOIN accounts c ON c.id=s.account_id AND c.email=s.from_address COLLATE NOCASE
         JOIN aliases a ON a.sl_alias_id=s.sl_alias_id AND a.enabled=1
         JOIN send_recipients r ON r.send_id=s.id
         WHERE ?1<>'' AND lower(trim(r.email))=?1 AND r.kind='to' AND r.error='' AND s.status='sent'
         ORDER BY s.id DESC LIMIT 1",
        params![address], |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?;
    let mut stmt = conn.prepare(
        "SELECT a.sl_alias_id, a.email,
                COALESCE(w.uses, 0), COALESCE(w.last_used, ''),
                COALESCE(t.uses, 0), COALESCE(t.last_used, '')
         FROM aliases a
         LEFT JOIN (
             SELECT s.sl_alias_id AS alias_id, COUNT(DISTINCT s.id) AS uses, MAX(s.created_at) AS last_used
             FROM sends s
             JOIN send_recipients r ON r.send_id = s.id
             WHERE ?1 <> '' AND lower(trim(r.email)) = ?1
             GROUP BY s.sl_alias_id
         ) w ON w.alias_id = a.sl_alias_id
         LEFT JOIN (
             SELECT sl_alias_id AS alias_id, COUNT(*) AS uses, MAX(created_at) AS last_used
             FROM sends
             GROUP BY sl_alias_id
         ) t ON t.alias_id = a.sl_alias_id
         WHERE a.enabled = 1
         ORDER BY a.sl_alias_id ASC",
    )?;
    let rows: Vec<(i64, String, i64, String, i64, String)> = stmt
        .query_map(params![address], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })?
        .collect::<Result<_>>()?;

    let suggestion = |id: i64, email: String, uses: i64, last_used: String, reason: &str| AliasSuggestion {
        last_account_id: last.filter(|pair| pair.0 == id).map(|pair| pair.1),
        sl_alias_id: id,
        email,
        enabled: true,
        uses,
        last_used,
        reason: reason.to_string(),
    };
    let (mut to_recipient, mut most_used, mut unused) = (Vec::new(), Vec::new(), Vec::new());
    for (id, email, with_uses, with_last, all_uses, all_last) in rows {
        if with_uses > 0 {
            to_recipient.push(suggestion(id, email, with_uses, with_last, "to_recipient"));
        } else if all_uses > 0 {
            most_used.push(suggestion(id, email, all_uses, all_last, "most_used"));
        } else {
            unused.push(suggestion(id, email, 0, String::new(), ""));
        }
    }
    to_recipient.sort_by(by_use);
    most_used.sort_by(by_use);
    if to_recipient.is_empty() && most_used.is_empty() {
        if let Some(first) = unused.first_mut() {
            first.reason = "default".to_string();
        }
    }
    to_recipient.extend(most_used);
    to_recipient.extend(unused);
    Ok(to_recipient)
}

// --- Sends ---

/// One person a message went to. `email` is the plain address, in lower case. `reverse_alias_address` is the address
/// the message was actually mailed to.
pub struct NewRecipient<'a> {
    pub kind: &'a str,
    pub name: &'a str,
    pub email: &'a str,
    pub reverse_alias_address: &'a str,
}

/// A message that went out, as it is recorded.
pub struct NewSend<'a> {
    pub insecure: bool,
    pub created_at: &'a str,
    pub sl_alias_id: i64,
    pub subject: &'a str,
    pub body: &'a str,
    pub account_id: i64,
    pub from_address: &'a str,
    // The Message-ID header the message carried, with its angle brackets. Replies are tied to the send through it.
    pub message_id: &'a str,
    pub recipients: &'a [NewRecipient<'a>],
}

/// Records a message that went out, with its recipients, and returns the send id. Both are saved or neither is.
pub fn record_send(conn: &mut Connection, send: &NewSend) -> Result<i64> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO sends (created_at, sl_alias_id, subject, body, status, error, insecure, account_id, from_address, message_id)
         VALUES (?, ?, ?, ?, 'sent', '', ?, ?, ?, ?)",
        params![send.created_at, send.sl_alias_id, send.subject, send.body, send.insecure, send.account_id, send.from_address, send.message_id],
    )?;
    let send_id = tx.last_insert_rowid();
    for recipient in send.recipients {
        tx.execute(
            "INSERT INTO send_recipients (send_id, kind, name, email, reverse_alias_address, error) VALUES (?, ?, ?, ?, ?, '')",
            params![send_id, recipient.kind, recipient.name, recipient.email, recipient.reverse_alias_address],
        )?;
    }
    tx.commit()?;
    Ok(send_id)
}

/// The people a send went to, in the order they were recorded.
pub fn send_recipients(conn: &Connection, send_id: i64) -> Result<Vec<Recipient>> {
    let mut stmt = conn.prepare(
        "SELECT kind, name, email, reverse_alias_address, error FROM send_recipients WHERE send_id = ? ORDER BY id",
    )?;
    let rows = stmt
        .query_map(params![send_id], |r| {
            Ok(Recipient {
                kind: r.get(0)?,
                name: r.get(1)?,
                email: r.get(2)?,
                reverse_alias_address: r.get(3)?,
                error: r.get(4)?,
            })
        })?
        .collect::<Result<_>>();
    rows
}

// --- Drafts ---

const DRAFT_COLUMNS: &str = "id, updated_at, account_id, alias_id, to_addrs, cc_addrs, bcc_addrs, subject, body_text, body_html";

fn draft_from_row(r: &rusqlite::Row) -> Result<Draft> {
    Ok(Draft {
        id: r.get(0)?,
        updated_at: r.get(1)?,
        account_id: r.get(2)?,
        alias_id: r.get(3)?,
        to: r.get(4)?,
        cc: r.get(5)?,
        bcc: r.get(6)?,
        subject: r.get(7)?,
        body_text: r.get(8)?,
        body_html: r.get(9)?,
    })
}

/// Saves a draft in this database. Nothing is sent to a server. No id inserts a new draft, and an id updates that
/// draft, or fails when there is none. `now` is the time to record, so the caller decides the clock. A draft whose
/// account has since been deleted is kept without an account, the same as when an account is deleted later.
/// The HTML is checked with the rules a send applies, and a draft that breaks them is not saved. The editor loads
/// drafts back into the page, so a draft cannot keep HTML that a send would refuse.
pub fn save_draft(conn: &Connection, input: &DraftInput, now: &str) -> Result<Draft, String> {
    crate::html_check::check_outgoing_html(&input.body_html)?;
    let id = match input.id {
        None => {
            conn.execute(
                "INSERT INTO drafts (updated_at, account_id, alias_id, to_addrs, cc_addrs, bcc_addrs, subject, body_text, body_html)
                 VALUES (?, (SELECT id FROM accounts WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)",
                params![
                    now,
                    input.account_id,
                    input.alias_id,
                    input.to,
                    input.cc,
                    input.bcc,
                    input.subject,
                    input.body_text,
                    input.body_html
                ],
            )
            .map_err(|e| e.to_string())?;
            conn.last_insert_rowid()
        }
        Some(id) => {
            let changed = conn
                .execute(
                    "UPDATE drafts SET updated_at = ?, account_id = (SELECT id FROM accounts WHERE id = ?), alias_id = ?,
                            to_addrs = ?, cc_addrs = ?, bcc_addrs = ?, subject = ?, body_text = ?, body_html = ?
                     WHERE id = ?",
                    params![
                        now,
                        input.account_id,
                        input.alias_id,
                        input.to,
                        input.cc,
                        input.bcc,
                        input.subject,
                        input.body_text,
                        input.body_html,
                        id
                    ],
                )
                .map_err(|e| e.to_string())?;
            if changed == 0 {
                return Err("Draft not found.".to_string());
            }
            id
        }
    };
    conn.query_row(&format!("SELECT {DRAFT_COLUMNS} FROM drafts WHERE id = ?"), params![id], draft_from_row)
        .map_err(|e| e.to_string())
}

/// Every draft, the most recently saved first. Drafts saved in the same instant come in the order they were made.
pub fn list_drafts(conn: &Connection) -> Result<Vec<Draft>> {
    let mut stmt = conn.prepare(&format!("SELECT {DRAFT_COLUMNS} FROM drafts ORDER BY updated_at DESC, id DESC"))?;
    let rows = stmt.query_map([], draft_from_row)?.collect::<Result<_>>();
    rows
}

/// Removes the row of a message whose copy has moved on the server. The copy is in its new folder now. The other messages
/// and the copies the app knows of are left as they are.
pub fn remove_moved_message(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM inbox_messages WHERE id = ?", params![id])?;
    Ok(())
}

/// Deletes a draft. A draft that is already gone is not an error, so deleting twice does no harm.
pub fn delete_draft(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM drafts WHERE id = ?", params![id])?;
    Ok(())
}

// --- The inbox ---

/// Marks a message starred or not. Only this database changes. The mail server is never told.
pub fn set_starred(conn: &Connection, id: i64, starred: bool) -> Result<(), String> {
    let changed = conn
        .execute("UPDATE inbox_messages SET starred = ? WHERE id = ?", params![i64::from(starred), id])
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Unknown message.".to_string());
    }
    Ok(())
}

/// The first 120 characters of a message body, which the lists show under the subject.
pub fn snippet_of(body: &str) -> String {
    body.chars().take(120).collect()
}

const MAIL_COLUMNS: &str = "m.id, m.account_id, a.email, m.from_name, m.from_address, m.subject, m.date_header, m.received_at,
     m.seen, m.body_text, m.folder, m.starred, m.category";

// Reads the 13 columns of MAIL_COLUMNS. The body is returned as well, for the one caller that keeps all of it.
fn mail_row(r: &rusqlite::Row) -> Result<(MailRow, String)> {
    let body: String = r.get(9)?;
    let row = MailRow {
        id: r.get(0)?,
        account_id: r.get(1)?,
        account_email: r.get(2)?,
        folder: r.get(10)?,
        from_name: r.get(3)?,
        from_address: r.get(4)?,
        subject: r.get(5)?,
        date: r.get(6)?,
        received_at: r.get(7)?,
        seen: r.get::<_, i64>(8)? == 1,
        snippet: snippet_of(&body),
        replying_to: None,
        starred: r.get::<_, i64>(11)? == 1,
        category: r.get(12)?,
    };
    Ok((row, body))
}

/// The newest messages first. Only the folders an account checks are listed. Messages from other folders stay in the
/// database.
pub fn list_inbox(conn: &Connection, limit: i64) -> Result<Vec<MailRow>, String> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {MAIL_COLUMNS}
             FROM inbox_messages m
             JOIN accounts a ON a.id = m.account_id
             WHERE m.folder IN (SELECT f.name FROM imap_folders f WHERE f.account_id = m.account_id)
                OR (m.folder = 'INBOX' AND NOT EXISTS (SELECT 1 FROM imap_folders f WHERE f.account_id = m.account_id))
             ORDER BY m.id DESC
             LIMIT ?"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit], mail_row)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|(row, _)| row)
        .collect();
    Ok(rows)
}

/// One message with its text and HTML.
pub fn read_message(conn: &Connection, id: i64) -> Result<MailMessage, String> {
    conn.query_row(
        &format!(
            "SELECT {MAIL_COLUMNS}, m.to_header, m.body_html
             FROM inbox_messages m
             JOIN accounts a ON a.id = m.account_id
             WHERE m.id = ?"
        ),
        params![id],
        |r| {
            let (row, body) = mail_row(r)?;
            Ok(MailMessage {
                row,
                to_header: r.get(13)?,
                body_text: body,
                body_html: r.get(14)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

// --- Storage ---

/// What the database holds. The size of the file is read by the caller, because an in-memory database has none.
pub fn storage_usage(conn: &Connection, database_bytes: i64) -> Result<StorageUsage> {
    let messages: i64 = conn.query_row("SELECT COUNT(*) FROM inbox_messages", [], |r| r.get(0))?;
    let drafts: i64 = conn.query_row("SELECT COUNT(*) FROM drafts", [], |r| r.get(0))?;
    Ok(StorageUsage {
        database_bytes,
        messages,
        drafts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // The inbox table as the first versions made it: no body_html and no folder column.
    const OLDEST_INBOX: &str = "CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT);
         CREATE TABLE inbox_messages (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             account_id INTEGER NOT NULL,
             uidvalidity INTEGER NOT NULL,
             uid INTEGER NOT NULL,
             message_id TEXT NOT NULL DEFAULT '',
             in_reply_to TEXT NOT NULL DEFAULT '',
             references_header TEXT NOT NULL DEFAULT '',
             from_name TEXT NOT NULL DEFAULT '',
             from_address TEXT NOT NULL DEFAULT '',
             to_header TEXT NOT NULL DEFAULT '',
             subject TEXT NOT NULL DEFAULT '',
             date_header TEXT NOT NULL DEFAULT '',
             received_at TEXT NOT NULL,
             body_text TEXT NOT NULL DEFAULT '',
             seen INTEGER NOT NULL DEFAULT 0,
             UNIQUE (account_id, uidvalidity, uid)
         );";

    #[test]
    fn migration_adds_body_html_to_an_older_inbox_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(OLDEST_INBOX).unwrap();
        init_schema(&conn).unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(inbox_messages)").unwrap();
        let names: Vec<String> = stmt.query_map([], |row| row.get(1)).unwrap().filter_map(Result::ok).collect();
        assert!(names.iter().any(|name| name == "body_html"));
    }

    #[test]
    fn folder_migration_keeps_every_message_its_id_and_the_id_counter() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(OLDEST_INBOX).unwrap();
        conn.execute_batch(
            "INSERT INTO accounts (id) VALUES (1);
             INSERT INTO inbox_messages (id, account_id, uidvalidity, uid, received_at, seen) VALUES
                 (1, 1, 7, 10, 'a', 0), (2, 1, 7, 11, 'b', 1), (3, 1, 7, 12, 'c', 0);
             DELETE FROM inbox_messages WHERE id = 3;",
        )
        .unwrap();
        init_schema(&conn).unwrap();

        let rows: Vec<(i64, String, i64)> = conn
            .prepare("SELECT id, folder, uid FROM inbox_messages ORDER BY id")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(rows, vec![(1, "INBOX".to_string(), 10), (2, "INBOX".to_string(), 11)]);
        // The counter is kept, so the deleted id 3 is not handed out again.
        conn.execute("INSERT INTO inbox_messages (account_id, uidvalidity, uid, received_at) VALUES (1, 7, 13, 'd')", [])
            .unwrap();
        let newest: i64 = conn.query_row("SELECT MAX(id) FROM inbox_messages", [], |row| row.get(0)).unwrap();
        assert_eq!(newest, 4);
    }

    #[test]
    fn the_same_uid_can_be_stored_once_in_each_folder() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'smtp.example.org', 587, 'starttls')",
            [],
        )
        .unwrap();
        for folder in ["INBOX", "Archive"] {
            conn.execute(
                "INSERT INTO inbox_messages (account_id, folder, uidvalidity, uid, received_at) VALUES (1, ?, 7, 10, 'a')",
                params![folder],
            )
            .unwrap();
        }
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM inbox_messages", [], |row| row.get(0)).unwrap();
        assert_eq!(count, 2);
        assert!(conn
            .execute("INSERT INTO inbox_messages (account_id, folder, uidvalidity, uid, received_at) VALUES (1, 'INBOX', 7, 10, 'a')", [])
            .is_err());
    }

    #[test]
    fn a_new_account_checks_inbox_until_a_choice_is_saved() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'smtp.example.org', 587, 'starttls')",
            [],
        )
        .unwrap();
        assert_eq!(checked_folders(&conn, 1).unwrap(), vec!["INBOX".to_string()]);

        save_folder_choice(&conn, 1, "Archive", true).unwrap();
        // The first choice keeps INBOX as well, and INBOX is listed first.
        assert_eq!(checked_folders(&conn, 1).unwrap(), vec!["INBOX".to_string(), "Archive".to_string()]);
        // The Inbox name is the same in any case, so this unchecks INBOX.
        save_folder_choice(&conn, 1, "inbox", false).unwrap();
        assert_eq!(checked_folders(&conn, 1).unwrap(), vec!["Archive".to_string()]);
        // The last folder cannot be unchecked, so the account always has one to read.
        assert!(save_folder_choice(&conn, 1, "Archive", false).is_err());
        assert_eq!(checked_folders(&conn, 1).unwrap(), vec!["Archive".to_string()]);
        assert!(save_folder_choice(&conn, 1, "", true).is_err());
        assert!(save_folder_choice(&conn, 1, "bad\nname", true).is_err());
    }

    #[test]
    fn preferences_must_be_a_small_object() {
        assert!(preferences_json(&serde_json::json!({ "theme": "dark" })).is_ok());
        assert!(preferences_json(&serde_json::json!(["not", "an", "object"])).is_err());
        let fits = serde_json::json!({ "signatures": { "1": "x".repeat(60_000) } });
        assert!(preferences_json(&fits).is_ok());
        let big = serde_json::json!({ "signatures": { "1": "x".repeat(70_000) } });
        assert!(preferences_json(&big).is_err());
    }

    #[test]
    fn resolve_db_path_prefers_the_env_folder() {
        let path = resolve_db_path(Path::new("/app-data"), Some("/dev-data".to_string()));
        assert_eq!(path, PathBuf::from("/dev-data/app.db"));
    }

    #[test]
    fn resolve_db_path_uses_app_data_when_env_is_blank() {
        let path = resolve_db_path(Path::new("/app-data"), Some("  ".to_string()));
        assert_eq!(path, PathBuf::from("/app-data/app.db"));
    }

    #[test]
    fn test_schema_init_and_secrets() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let sbox = SecretBox::new("test-key-12345");
        put_secret(&conn, &sbox, "sl_api_key", "secret-token-abc").unwrap();

        assert!(has_secret(&conn, "sl_api_key"));
        let retrieved = get_secret(&conn, &sbox, "sl_api_key").unwrap();
        assert_eq!(retrieved, "secret-token-abc");

        delete_secret(&conn, "sl_api_key").unwrap();
        assert!(!has_secret(&conn, "sl_api_key"));
    }

    // An account with both passwords saved, and the SimpleLogin key, which is kept apart from them.
    fn account_with_passwords() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, from_name, smtp_host, smtp_port, smtp_tls, smtp_username)
             VALUES ('me@example.org', 'Me', 'Smtp.example.org', 587, 'starttls', 'me')",
            [],
        )
        .unwrap();
        let sbox = SecretBox::new("test-key-12345");
        put_secret(&conn, &sbox, "account_1_smtp_password", "test-password").unwrap();
        put_secret(&conn, &sbox, "account_1_imap_password", "test-password").unwrap();
        put_secret(&conn, &sbox, "sl_api_key", "test-key").unwrap();
        conn
    }

    // Whether the sending and the receiving passwords are still saved.
    fn passwords_saved(conn: &Connection) -> (bool, bool) {
        (has_secret(conn, "account_1_smtp_password"), has_secret(conn, "account_1_imap_password"))
    }

    #[test]
    fn switching_receiving_on_saves_it_and_clears_the_saved_passwords() {
        let mut conn = account_with_passwords();
        let body = serde_json::json!({
            "smtp": { "host": "Smtp.example.org", "port": 587, "tls": "starttls", "username": "me" },
            "imap": { "enabled": true, "host": "imap.example.org", "port": 993, "security": "ssl", "login": "same", "username": "" }
        });
        apply_account_update(&mut conn, 1, &body).unwrap();
        let (enabled, host): (i64, String) = conn
            .query_row("SELECT imap_enabled, imap_host FROM accounts WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((enabled, host.as_str()), (1, "imap.example.org"));
        // A connection setting changed, so both passwords are cleared. The SimpleLogin key is not an account password.
        assert_eq!(passwords_saved(&conn), (false, false));
        assert!(has_secret(&conn, "sl_api_key"));
    }

    #[test]
    fn a_name_change_keeps_the_saved_passwords() {
        let mut conn = account_with_passwords();
        apply_account_update(&mut conn, 1, &serde_json::json!({ "from_name": "Me Example" })).unwrap();
        let name: String = conn.query_row("SELECT from_name FROM accounts WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(name, "Me Example");
        assert_eq!(passwords_saved(&conn), (true, true));
    }

    #[test]
    fn a_host_that_differs_only_in_case_is_not_a_change() {
        let mut conn = account_with_passwords();
        let body = serde_json::json!({ "smtp": { "host": "smtp.example.org", "port": 587, "tls": "starttls", "username": "me" } });
        apply_account_update(&mut conn, 1, &body).unwrap();
        assert_eq!(passwords_saved(&conn), (true, true));
    }

    #[test]
    fn an_invalid_edit_changes_nothing() {
        let mut conn = account_with_passwords();
        let body = serde_json::json!({
            "from_name": "Changed",
            "imap": { "enabled": true, "host": "imap.example.org", "port": 993, "security": "tls-please", "login": "same", "username": "" }
        });
        assert!(apply_account_update(&mut conn, 1, &body).is_err());
        let name: String = conn.query_row("SELECT from_name FROM accounts WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(name, "Me");
        assert_eq!(passwords_saved(&conn), (true, true));
    }

    #[test]
    fn test_settings_storage() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        set_setting_json(&conn, "sl_base_url", "\"https://custom.simplelogin.io\"").unwrap();
        let val = get_setting_json(&conn, "sl_base_url").unwrap();
        assert_eq!(val, "\"https://custom.simplelogin.io\"");
    }

    // --- The new columns and the drafts table ---

    // The inbox table as the build before this one made it: it has folders and HTML, but no star and no category.
    const PREVIOUS_INBOX: &str = "CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT);
         CREATE TABLE inbox_messages (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             account_id INTEGER NOT NULL,
             folder TEXT NOT NULL DEFAULT 'INBOX',
             uidvalidity INTEGER NOT NULL,
             uid INTEGER NOT NULL,
             message_id TEXT NOT NULL DEFAULT '',
             in_reply_to TEXT NOT NULL DEFAULT '',
             references_header TEXT NOT NULL DEFAULT '',
             from_name TEXT NOT NULL DEFAULT '',
             from_address TEXT NOT NULL DEFAULT '',
             to_header TEXT NOT NULL DEFAULT '',
             subject TEXT NOT NULL DEFAULT '',
             date_header TEXT NOT NULL DEFAULT '',
             received_at TEXT NOT NULL,
             body_text TEXT NOT NULL DEFAULT '',
             body_html TEXT NOT NULL DEFAULT '',
             seen INTEGER NOT NULL DEFAULT 0,
             UNIQUE (account_id, folder, uidvalidity, uid)
         );";

    fn inbox_columns(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("PRAGMA table_info(inbox_messages)").unwrap();
        stmt.query_map([], |row| row.get(1)).unwrap().filter_map(Result::ok).collect()
    }

    #[test]
    fn the_oldest_inbox_gains_the_star_and_the_category_after_the_folder_rebuild() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(OLDEST_INBOX).unwrap();
        conn.execute_batch(
            "INSERT INTO accounts (id) VALUES (1);
             INSERT INTO inbox_messages (id, account_id, uidvalidity, uid, received_at) VALUES (1, 1, 7, 10, 'a');",
        )
        .unwrap();
        init_schema(&conn).unwrap();
        // The folder step rebuilds the table, and the two new columns must survive it.
        let names = inbox_columns(&conn);
        assert!(names.contains(&"starred".to_string()) && names.contains(&"category".to_string()));
        let (starred, category): (i64, String) = conn
            .query_row("SELECT starred, category FROM inbox_messages WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((starred, category.as_str()), (0, "primary"));
    }

    #[test]
    fn the_previous_inbox_gains_the_columns_and_keeps_its_mail() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(PREVIOUS_INBOX).unwrap();
        conn.execute_batch(
            "INSERT INTO accounts (id) VALUES (1);
             INSERT INTO inbox_messages (id, account_id, uidvalidity, uid, received_at, subject, seen)
             VALUES (1, 1, 7, 10, 'a', 'Kept', 1), (2, 1, 7, 11, 'b', 'Also kept', 0);",
        )
        .unwrap();
        init_schema(&conn).unwrap();
        let rows: Vec<(i64, String, i64, i64, String)> = conn
            .prepare("SELECT id, subject, seen, starred, category FROM inbox_messages ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            rows,
            vec![
                (1, "Kept".to_string(), 1, 0, "primary".to_string()),
                (2, "Also kept".to_string(), 0, 0, "primary".to_string())
            ]
        );
    }

    #[test]
    fn a_new_inbox_has_the_columns_and_the_schema_can_run_twice() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();
        let names = inbox_columns(&conn);
        assert_eq!(names.iter().filter(|name| *name == "starred").count(), 1);
        assert_eq!(names.iter().filter(|name| *name == "category").count(), 1);
        conn.execute("INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'h', 587, 'ssl')", [])
            .unwrap();
        conn.execute("INSERT INTO inbox_messages (account_id, uidvalidity, uid, received_at) VALUES (1, 1, 1, 'a')", []).unwrap();
        let (starred, category): (i64, String) = conn
            .query_row("SELECT starred, category FROM inbox_messages", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((starred, category.as_str()), (0, "primary"));
    }

    // --- Helpers for the tests below ---

    fn db_with_account() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (email, smtp_host, smtp_port, smtp_tls) VALUES ('me@example.org', 'smtp.example.org', 587, 'starttls')",
            [],
        )
        .unwrap();
        conn
    }

    fn add_alias(conn: &Connection, id: i64, email: &str, enabled: bool) {
        conn.execute(
            "INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) VALUES (?, ?, ?, 'a')",
            params![id, email, i64::from(enabled)],
        )
        .unwrap();
    }

    // A send from one alias at one time, to the listed addresses. Each address is stored as written.
    fn add_send(conn: &Connection, alias_id: i64, created_at: &str, recipients: &[&str]) -> i64 {
        conn.execute(
            "INSERT INTO sends (created_at, sl_alias_id, subject, body, status, account_id, from_address, message_id)
             VALUES (?, ?, 'Hi', 'Body', 'sent', 1, 'me@example.org', '')",
            params![created_at, alias_id],
        )
        .unwrap();
        let id = conn.last_insert_rowid();
        for email in recipients {
            conn.execute(
                "INSERT INTO send_recipients (send_id, kind, name, email, reverse_alias_address) VALUES (?, 'to', '', ?, 'rev@sl.example')",
                params![id, email],
            )
            .unwrap();
        }
        id
    }

    fn summary(list: &[AliasSuggestion]) -> Vec<(i64, &str, i64, &str)> {
        list.iter().map(|s| (s.sl_alias_id, s.reason.as_str(), s.uses, s.last_used.as_str())).collect()
    }

    // Six enabled aliases and one disabled alias, with a history that exercises every group.
    fn alias_history() -> Connection {
        let conn = db_with_account();
        for (id, name) in [(1, "a"), (3, "c"), (4, "d"), (5, "e"), (6, "f"), (7, "g")] {
            add_alias(&conn, id, &format!("{name}@sl.example"), true);
        }
        add_alias(&conn, 2, "b@sl.example", false);
        add_send(&conn, 3, "2026-10-01T10:00:00+00:00", &["mom@example.org"]);
        add_send(&conn, 3, "2026-10-03T10:00:00+00:00", &["mom@example.org"]);
        add_send(&conn, 1, "2026-10-02T10:00:00+00:00", &["mom@example.org"]);
        add_send(&conn, 7, "2026-10-09T10:00:00+00:00", &["mom@example.org"]);
        for day in ["04", "05", "06"] {
            add_send(&conn, 1, &format!("2026-10-{day}T10:00:00+00:00"), &["dad@example.org"]);
        }
        for day in ["07", "08"] {
            add_send(&conn, 5, &format!("2026-10-{day}T10:00:00+00:00"), &["dad@example.org"]);
        }
        for day in ["10", "11", "12"] {
            add_send(&conn, 6, &format!("2026-10-{day}T10:00:00+00:00"), &["dad@example.org"]);
        }
        // The disabled alias has written to Mom most of all. It must still be left out.
        for day in ["13", "14", "15", "16", "17"] {
            add_send(&conn, 2, &format!("2026-10-{day}T10:00:00+00:00"), &["mom@example.org"]);
        }
        conn
    }

    #[test]
    fn auto_sender_uses_latest_successful_pair_not_frequency() {
        let conn = alias_history();
        let id = add_send(&conn, 1, "later", &["mom@example.org"]);
        conn.execute("UPDATE sends SET status='failed' WHERE id=?", [id]).unwrap();
        let list = alias_suggestions(&conn, "MOM@example.org").unwrap();
        let pairs: Vec<_> = list.iter().filter_map(|a| a.last_account_id.map(|id| (a.sl_alias_id, id))).collect();
        assert_eq!(pairs, vec![(7, 1)]);
        conn.execute("UPDATE accounts SET email='other@example.org'", []).unwrap();
        assert!(alias_suggestions(&conn, "mom@example.org").unwrap().iter().all(|a| a.last_account_id.is_none()));
    }

    #[test]
    fn a_recipient_with_a_history_gets_the_aliases_used_with_them_first() {
        let conn = alias_history();
        let list = alias_suggestions(&conn, "mom@example.org").unwrap();
        assert_eq!(
            summary(&list),
            vec![
                // Used with Mom: by how often, then by the most recent use.
                (3, "to_recipient", 2, "2026-10-03T10:00:00+00:00"),
                (7, "to_recipient", 1, "2026-10-09T10:00:00+00:00"),
                (1, "to_recipient", 1, "2026-10-02T10:00:00+00:00"),
                // Not used with Mom, but used: by how often overall.
                (6, "most_used", 3, "2026-10-12T10:00:00+00:00"),
                (5, "most_used", 2, "2026-10-08T10:00:00+00:00"),
                // Never used, listed last.
                (4, "", 0, ""),
            ]
        );
        assert!(list.iter().all(|s| s.enabled));
        assert!(list.iter().all(|s| s.sl_alias_id != 2), "the disabled alias is left out");
        assert_eq!(list[0].email, "c@sl.example");
    }

    #[test]
    fn a_recipient_with_no_history_gets_the_most_used_aliases() {
        let conn = alias_history();
        let list = alias_suggestions(&conn, "stranger@example.org").unwrap();
        assert_eq!(
            summary(&list),
            vec![
                (1, "most_used", 4, "2026-10-06T10:00:00+00:00"),
                (6, "most_used", 3, "2026-10-12T10:00:00+00:00"),
                (5, "most_used", 2, "2026-10-08T10:00:00+00:00"),
                (3, "most_used", 2, "2026-10-03T10:00:00+00:00"),
                (7, "most_used", 1, "2026-10-09T10:00:00+00:00"),
                (4, "", 0, ""),
            ]
        );
        assert!(!list.iter().any(|s| s.reason == "to_recipient"));
    }

    #[test]
    fn with_nothing_sent_yet_exactly_one_alias_is_the_default() {
        let conn = db_with_account();
        add_alias(&conn, 5, "e@sl.example", true);
        add_alias(&conn, 2, "b@sl.example", false);
        add_alias(&conn, 9, "i@sl.example", true);
        let list = alias_suggestions(&conn, "mom@example.org").unwrap();
        // The first enabled alias by id is the default. The disabled one is left out.
        assert_eq!(summary(&list), vec![(5, "default", 0, ""), (9, "", 0, "")]);
        assert_eq!(list.iter().filter(|s| s.reason == "default").count(), 1);
    }

    #[test]
    fn when_only_a_disabled_alias_was_used_the_first_enabled_alias_is_the_default() {
        let conn = db_with_account();
        add_alias(&conn, 1, "a@sl.example", false);
        add_alias(&conn, 2, "b@sl.example", true);
        add_alias(&conn, 3, "c@sl.example", true);
        add_send(&conn, 1, "2026-10-01T10:00:00+00:00", &["mom@example.org"]);
        let list = alias_suggestions(&conn, "mom@example.org").unwrap();
        assert_eq!(summary(&list), vec![(2, "default", 0, ""), (3, "", 0, "")]);
    }

    #[test]
    fn no_aliases_gives_an_empty_list() {
        let conn = db_with_account();
        assert!(alias_suggestions(&conn, "mom@example.org").unwrap().is_empty());
    }

    #[test]
    fn the_recipient_may_be_written_as_a_name_and_address_in_any_case() {
        let conn = db_with_account();
        add_alias(&conn, 1, "a@sl.example", true);
        add_alias(&conn, 2, "b@sl.example", true);
        // The stored address is not lower case, and the one typed is a full mailbox.
        add_send(&conn, 2, "2026-10-01T10:00:00+00:00", &["Mom@Example.org"]);
        let list = alias_suggestions(&conn, "\"Mom\" <MOM@example.ORG>").unwrap();
        assert_eq!(list[0].sl_alias_id, 2);
        assert_eq!(list[0].reason, "to_recipient");
    }

    #[test]
    fn a_send_that_lists_the_address_twice_counts_once() {
        let conn = db_with_account();
        add_alias(&conn, 1, "a@sl.example", true);
        add_send(&conn, 1, "2026-10-01T10:00:00+00:00", &["mom@example.org", "mom@example.org"]);
        let list = alias_suggestions(&conn, "mom@example.org").unwrap();
        assert_eq!(summary(&list), vec![(1, "to_recipient", 1, "2026-10-01T10:00:00+00:00")]);
    }

    #[test]
    fn an_empty_recipient_matches_no_history() {
        let conn = alias_history();
        let list = alias_suggestions(&conn, "  ").unwrap();
        assert!(!list.iter().any(|s| s.reason == "to_recipient"));
        assert_eq!(list[0].sl_alias_id, 1);
    }

    #[test]
    fn a_mailbox_is_split_into_a_name_and_a_lower_case_address() {
        assert_eq!(split_mailbox("Ana Ruiz <Ana@Example.org>"), ("Ana Ruiz".to_string(), "ana@example.org".to_string()));
        assert_eq!(split_mailbox("\"Ruiz, Ana\" <ana@example.org>"), ("Ruiz, Ana".to_string(), "ana@example.org".to_string()));
        assert_eq!(split_mailbox("  Bob@Example.org "), (String::new(), "bob@example.org".to_string()));
        assert_eq!(split_mailbox("<carl@example.org>"), (String::new(), "carl@example.org".to_string()));
        assert_eq!(split_mailbox(""), (String::new(), String::new()));
    }

    // --- Recording a send ---

    fn one_send<'a>(recipients: &'a [NewRecipient<'a>]) -> NewSend<'a> {
        NewSend {
            insecure: false,
            created_at: "2026-10-22T09:00:00+00:00",
            sl_alias_id: 2,
            subject: "Hi",
            body: "Body",
            account_id: 1,
            from_address: "me@example.org",
            message_id: "<m1@example.org>",
            recipients,
        }
    }

    #[test]
    fn a_recorded_send_keeps_its_message_id_and_its_recipients() {
        let mut conn = db_with_account();
        add_alias(&conn, 2, "b@sl.example", true);
        let people = [NewRecipient { kind: "to", name: "Mom", email: "mom@example.org", reverse_alias_address: "rev1@sl.example" }];
        let mut message = one_send(&people);
        message.insecure = true;
        let id = record_send(&mut conn, &message).unwrap();
        assert!(conn.query_row("SELECT insecure FROM sends WHERE id=?", [id], |r| r.get::<_, bool>(0)).unwrap());

        let (status, message_id, alias, account): (String, String, i64, i64) = conn
            .query_row("SELECT status, message_id, sl_alias_id, account_id FROM sends WHERE id = ?", params![id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .unwrap();
        assert_eq!((status.as_str(), message_id.as_str(), alias, account), ("sent", "<m1@example.org>", 2, 1));
        let recipients = send_recipients(&conn, id).unwrap();
        assert_eq!(recipients.len(), 1);
        assert_eq!(
            (recipients[0].kind.as_str(), recipients[0].name.as_str(), recipients[0].email.as_str()),
            ("to", "Mom", "mom@example.org")
        );
        assert_eq!(recipients[0].reverse_alias_address, "rev1@sl.example");
        assert_eq!(recipients[0].error, "");
    }

    #[test]
    fn a_recorded_send_makes_its_alias_the_first_suggestion_for_that_recipient() {
        // The two halves together: what the app records when it sends is what the suggestions read.
        let mut conn = db_with_account();
        add_alias(&conn, 1, "a@sl.example", true);
        add_alias(&conn, 2, "b@sl.example", true);
        let (_, address) = split_mailbox("Mom <MOM@Example.org>");
        let people = [NewRecipient { kind: "to", name: "Mom", email: &address, reverse_alias_address: "rev1@sl.example" }];
        record_send(&mut conn, &one_send(&people)).unwrap();
        let list = alias_suggestions(&conn, "mom@example.org").unwrap();
        assert_eq!((list[0].sl_alias_id, list[0].reason.as_str(), list[0].uses), (2, "to_recipient", 1));
        let other = alias_suggestions(&conn, "dad@example.org").unwrap();
        assert_eq!((other[0].sl_alias_id, other[0].reason.as_str()), (2, "most_used"));
    }

    #[test]
    fn a_send_whose_recipients_cannot_be_recorded_is_not_recorded_at_all() {
        let mut conn = db_with_account();
        add_alias(&conn, 2, "b@sl.example", true);
        let people = [NewRecipient { kind: "carbon-copy", name: "", email: "mom@example.org", reverse_alias_address: "r@sl.example" }];
        assert!(record_send(&mut conn, &one_send(&people)).is_err());
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM sends", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
    }

    // --- Drafts ---

    #[test]
    fn saving_without_an_id_inserts_a_draft() {
        let conn = db_with_account();
        let input = DraftInput {
            account_id: Some(1),
            alias_id: Some(7),
            to: "mom@example.org".to_string(),
            cc: "dad@example.org".to_string(),
            bcc: "me@example.org".to_string(),
            subject: "Hi".to_string(),
            body_text: "Hello".to_string(),
            body_html: "<p>Hello</p>".to_string(),
            ..Default::default()
        };
        let saved = save_draft(&conn, &input, "2026-10-22T09:00:00+00:00").unwrap();
        assert_eq!(
            saved,
            Draft {
                id: 1,
                updated_at: "2026-10-22T09:00:00+00:00".to_string(),
                account_id: Some(1),
                alias_id: Some(7),
                to: "mom@example.org".to_string(),
                cc: "dad@example.org".to_string(),
                bcc: "me@example.org".to_string(),
                subject: "Hi".to_string(),
                body_text: "Hello".to_string(),
                body_html: "<p>Hello</p>".to_string(),
            }
        );
        assert_eq!(list_drafts(&conn).unwrap(), vec![saved]);
    }

    #[test]
    fn saving_with_an_id_updates_that_draft_and_no_other() {
        let conn = db_with_account();
        let first = save_draft(&conn, &DraftInput { subject: "First".to_string(), ..Default::default() }, "2026-10-22T09:00:00+00:00").unwrap();
        let second = save_draft(&conn, &DraftInput { subject: "Second".to_string(), ..Default::default() }, "2026-10-22T09:01:00+00:00").unwrap();
        let changed = DraftInput {
            id: Some(first.id),
            subject: "First, changed".to_string(),
            body_text: "More text".to_string(),
            ..Default::default()
        };
        let updated = save_draft(&conn, &changed, "2026-10-22T09:05:00+00:00").unwrap();
        assert_eq!(updated.id, first.id);
        assert_eq!(updated.subject, "First, changed");
        assert_eq!(updated.body_text, "More text");
        assert_eq!(updated.updated_at, "2026-10-22T09:05:00+00:00");
        // The other draft is as it was, and no third row appeared.
        let all = list_drafts(&conn).unwrap();
        assert_eq!(all.len(), 2);
        assert!(all.contains(&second));
    }

    #[test]
    fn an_unknown_draft_id_is_an_error_and_creates_nothing() {
        let conn = db_with_account();
        let input = DraftInput { id: Some(99), subject: "Ghost".to_string(), ..Default::default() };
        let error = save_draft(&conn, &input, "2026-10-22T09:00:00+00:00").unwrap_err();
        assert!(error.contains("not found"), "got: {error}");
        assert!(list_drafts(&conn).unwrap().is_empty());
    }

    #[test]
    fn drafts_come_newest_first_and_an_update_moves_a_draft_to_the_top() {
        let conn = db_with_account();
        let a = save_draft(&conn, &DraftInput { subject: "a".to_string(), ..Default::default() }, "2026-10-22T09:01:00+00:00").unwrap();
        let b = save_draft(&conn, &DraftInput { subject: "b".to_string(), ..Default::default() }, "2026-10-22T09:02:00+00:00").unwrap();
        let c = save_draft(&conn, &DraftInput { subject: "c".to_string(), ..Default::default() }, "2026-10-22T09:03:00+00:00").unwrap();
        let ids = |conn: &Connection| list_drafts(conn).unwrap().iter().map(|d| d.id).collect::<Vec<_>>();
        assert_eq!(ids(&conn), vec![c.id, b.id, a.id]);

        save_draft(&conn, &DraftInput { id: Some(a.id), subject: "a, edited".to_string(), ..Default::default() }, "2026-10-22T09:10:00+00:00")
            .unwrap();
        assert_eq!(ids(&conn), vec![a.id, c.id, b.id]);

        // Two drafts saved in the same instant: the later one is listed first.
        let d = save_draft(&conn, &DraftInput { subject: "d".to_string(), ..Default::default() }, "2026-10-22T09:20:00+00:00").unwrap();
        let e = save_draft(&conn, &DraftInput { subject: "e".to_string(), ..Default::default() }, "2026-10-22T09:20:00+00:00").unwrap();
        assert_eq!(ids(&conn)[..2], [e.id, d.id]);
    }

    #[test]
    fn deleting_a_draft_removes_it_and_deleting_it_again_is_harmless() {
        let conn = db_with_account();
        let keep = save_draft(&conn, &DraftInput { subject: "keep".to_string(), ..Default::default() }, "2026-10-22T09:00:00+00:00").unwrap();
        let drop = save_draft(&conn, &DraftInput { subject: "drop".to_string(), ..Default::default() }, "2026-10-22T09:01:00+00:00").unwrap();
        delete_draft(&conn, drop.id).unwrap();
        assert_eq!(list_drafts(&conn).unwrap(), vec![keep]);
        delete_draft(&conn, drop.id).unwrap();
        delete_draft(&conn, 12345).unwrap();
        assert_eq!(list_drafts(&conn).unwrap().len(), 1);
    }

    #[test]
    fn a_draft_for_an_account_that_does_not_exist_is_kept_without_one() {
        let conn = db_with_account();
        let input = DraftInput { account_id: Some(42), subject: "Work".to_string(), ..Default::default() };
        let saved = save_draft(&conn, &input, "2026-10-22T09:00:00+00:00").unwrap();
        assert_eq!(saved.account_id, None);
        assert_eq!(saved.subject, "Work");
    }

    #[test]
    fn deleting_an_account_keeps_its_drafts() {
        let conn = db_with_account();
        let input = DraftInput { account_id: Some(1), subject: "Work".to_string(), ..Default::default() };
        let saved = save_draft(&conn, &input, "2026-10-22T09:00:00+00:00").unwrap();
        assert_eq!(saved.account_id, Some(1));
        conn.execute("DELETE FROM accounts WHERE id = 1", []).unwrap();
        let after = list_drafts(&conn).unwrap();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].account_id, None);
    }

    #[test]
    fn a_draft_keeps_html_only_when_a_send_would_accept_it() {
        let conn = db_with_account();
        let refused = DraftInput { account_id: Some(1), body_html: "<p>Hi</p><script>alert(1)</script>".to_string(), ..Default::default() };
        let error = save_draft(&conn, &refused, "2026-10-22T09:00:00+00:00").unwrap_err();
        assert!(error.contains("script"), "got: {error}");
        assert!(list_drafts(&conn).unwrap().is_empty());

        let kept = DraftInput { account_id: Some(1), body_html: "<p><b>Hi</b></p>".to_string(), ..Default::default() };
        let saved = save_draft(&conn, &kept, "2026-10-22T09:00:00+00:00").unwrap();
        let change = DraftInput { id: Some(saved.id), account_id: Some(1), body_html: "<iframe src=\"x\"></iframe>".to_string(), ..Default::default() };
        assert!(save_draft(&conn, &change, "2026-10-22T09:05:00+00:00").is_err());
        assert_eq!(list_drafts(&conn).unwrap()[0].body_html, "<p><b>Hi</b></p>");
    }

    #[test]
    fn removing_a_moved_message_keeps_the_other_messages_and_the_known_copies() {
        let conn = db_with_account();
        conn.execute_batch(
            "INSERT INTO inbox_messages (id, account_id, folder, uidvalidity, uid, received_at) VALUES
                (1, 1, 'INBOX', 7, 5, 'a'), (2, 1, 'INBOX', 7, 6, 'b');
             INSERT INTO inbox_copies (account_id, folder, uidvalidity, uid) VALUES (1, 'Archive', 7, 9);",
        )
        .unwrap();
        remove_moved_message(&conn, 1).unwrap();
        let left: Vec<i64> = conn
            .prepare("SELECT id FROM inbox_messages ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(left, vec![2]);
        let copies: i64 = conn.query_row("SELECT COUNT(*) FROM inbox_copies", [], |r| r.get(0)).unwrap();
        assert_eq!(copies, 1);
    }

    #[test]
    fn draft_input_accepts_missing_fields() {
        let input: DraftInput = serde_json::from_value(serde_json::json!({ "subject": "Only this" })).unwrap();
        assert_eq!(input.id, None);
        assert_eq!(input.subject, "Only this");
        assert_eq!(input.body_html, "");
    }

    #[test]
    fn a_draft_serialises_with_the_contract_field_names() {
        let conn = db_with_account();
        let saved = save_draft(&conn, &DraftInput { to: "mom@example.org".to_string(), ..Default::default() }, "2026-10-22T09:00:00+00:00").unwrap();
        let json = serde_json::to_value(&saved).unwrap();
        let mut keys: Vec<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            vec!["account_id", "alias_id", "bcc", "body_html", "body_text", "cc", "id", "subject", "to", "updated_at"]
        );
    }

    // --- The inbox: star, category, and the moved queries ---

    fn add_message(conn: &Connection, id: i64, folder: &str, starred: i64, category: &str) {
        conn.execute(
            "INSERT INTO inbox_messages (id, account_id, folder, uidvalidity, uid, received_at, subject, body_text, starred, category)
             VALUES (?, 1, ?, 1, ?, '2026-10-22T09:00:00+00:00', ?, 'Body text', ?, ?)",
            params![id, folder, id, format!("Subject {id}"), starred, category],
        )
        .unwrap();
    }

    fn starred_of(conn: &Connection, id: i64) -> i64 {
        conn.query_row("SELECT starred FROM inbox_messages WHERE id = ?", params![id], |r| r.get(0)).unwrap()
    }

    #[test]
    fn starring_changes_only_that_message_and_can_be_undone() {
        let conn = db_with_account();
        add_message(&conn, 1, "INBOX", 0, "primary");
        add_message(&conn, 2, "INBOX", 0, "primary");
        set_starred(&conn, 1, true).unwrap();
        assert_eq!((starred_of(&conn, 1), starred_of(&conn, 2)), (1, 0));
        set_starred(&conn, 1, false).unwrap();
        assert_eq!((starred_of(&conn, 1), starred_of(&conn, 2)), (0, 0));
    }

    #[test]
    fn starring_an_unknown_message_is_an_error() {
        let conn = db_with_account();
        assert!(set_starred(&conn, 77, true).is_err());
    }

    #[test]
    fn the_inbox_and_a_message_carry_the_star_as_a_boolean_and_the_category() {
        let conn = db_with_account();
        add_message(&conn, 1, "INBOX", 1, "social");
        add_message(&conn, 2, "INBOX", 0, "primary");
        let rows = list_inbox(&conn, 50).unwrap();
        // Newest first.
        assert_eq!(rows.iter().map(|r| r.id).collect::<Vec<_>>(), vec![2, 1]);
        assert!(!rows[0].starred && rows[0].category == "primary");
        assert!(rows[1].starred && rows[1].category == "social");
        assert_eq!(rows[1].snippet, "Body text");

        let message = read_message(&conn, 1).unwrap();
        assert!(message.row.starred);
        assert_eq!(message.row.category, "social");
        // On the wire the star is a JSON boolean, and the message is flattened onto its row.
        let json = serde_json::to_value(&message).unwrap();
        assert_eq!(json["starred"], serde_json::json!(true));
        assert_eq!(json["category"], serde_json::json!("social"));
        assert_eq!(json["body_text"], serde_json::json!("Body text"));
        assert!(read_message(&conn, 99).is_err());
    }

    #[test]
    fn the_inbox_lists_only_the_folders_that_are_checked() {
        let conn = db_with_account();
        add_message(&conn, 1, "INBOX", 0, "primary");
        add_message(&conn, 2, "Archive", 0, "primary");
        assert_eq!(list_inbox(&conn, 50).unwrap().iter().map(|r| r.id).collect::<Vec<_>>(), vec![1]);
        save_folder_choice(&conn, 1, "Archive", true).unwrap();
        assert_eq!(list_inbox(&conn, 50).unwrap().iter().map(|r| r.id).collect::<Vec<_>>(), vec![2, 1]);
        assert_eq!(list_inbox(&conn, 1).unwrap().len(), 1);
    }

    // --- Storage ---

    #[test]
    fn storage_counts_the_messages_and_the_drafts() {
        let conn = db_with_account();
        assert_eq!(storage_usage(&conn, 0).unwrap(), StorageUsage { database_bytes: 0, messages: 0, drafts: 0 });
        add_message(&conn, 1, "INBOX", 0, "primary");
        add_message(&conn, 2, "Archive", 0, "primary");
        add_message(&conn, 3, "INBOX", 1, "social");
        save_draft(&conn, &DraftInput::default(), "2026-10-22T09:00:00+00:00").unwrap();
        save_draft(&conn, &DraftInput::default(), "2026-10-22T09:01:00+00:00").unwrap();
        // Messages in folders that are not checked still take room in the database, so they are counted.
        assert_eq!(
            storage_usage(&conn, 4096).unwrap(),
            StorageUsage { database_bytes: 4096, messages: 3, drafts: 2 }
        );
    }
}
