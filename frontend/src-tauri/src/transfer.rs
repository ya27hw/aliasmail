//! Account-only first-run transfer. Account secrets never cross the webview bridge.
use crate::{
    crypto::SecretBox,
    db::{self, AppState},
};
use base64::{Engine, engine::general_purpose::URL_SAFE};
use fernet::Fernet;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Manager, State};

const PREFIX: &str = "AliasMail-Setup-v1.";
const LIMIT: usize = 1024 * 1024;
const TTL: Duration = Duration::from_secs(15 * 60);
const INVALID: &str = "This file does not match the current code or is damaged. Export a new file with this phone’s code.";
const DATABASE: &str = "Could not read or save the mailbox settings. No accounts were changed.";
const MISSING: &str =
    "Check the saved SimpleLogin key and passwords for each mailbox on the desktop.";
const EXPIRED: &str = "This transfer expired. Start again with a new code.";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Setup {
    server: String,
    api_key: String,
    accounts: Vec<Mailbox>,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Mailbox {
    email: String,
    from_name: String,
    default: bool,
    smtp_host: String,
    smtp_port: u16,
    smtp_tls: String,
    smtp_username: String,
    smtp_password: String,
    imap_enabled: bool,
    imap_host: String,
    imap_port: u16,
    imap_security: String,
    imap_login: String,
    imap_username: String,
    imap_password: Option<String>,
    folders: Vec<String>,
}

fn validate(data: &Setup) -> Result<()> {
    crate::simplelogin::check_address(&data.server).map_err(|_| INVALID)?;
    if data.api_key.trim().is_empty() || data.accounts.is_empty() {
        return Err(MISSING);
    }
    if data.accounts.len() > 100 || data.accounts.iter().filter(|a| a.default).count() != 1 {
        return Err("Choose one default mailbox before transferring.");
    }
    for a in &data.accounts {
        let safe = |s: &str| !s.trim().is_empty() && !s.chars().any(char::is_control);
        if !safe(&a.email)
            || !a.email.contains('@')
            || a.from_name.chars().any(char::is_control)
            || !safe(&a.smtp_host)
            || a.smtp_port == 0
            || !matches!(a.imap_login.as_str(), "same" | "own")
            || (a.imap_enabled && (!safe(&a.imap_host) || a.imap_port == 0))
            || a.folders.is_empty()
            || !a.folders.iter().all(|f| safe(f))
            || (a.imap_login == "same" && a.imap_password.is_some())
        {
            return Err(INVALID);
        }
        if !matches!(a.smtp_tls.as_str(), "ssl" | "starttls")
            || (a.imap_enabled && !matches!(a.imap_security.as_str(), "ssl" | "starttls"))
        {
            return Err("Enable encrypted SMTP and IMAP on the desktop before transferring.");
        }
        if a.smtp_password.is_empty()
            || (a.imap_enabled
                && a.imap_login == "own"
                && a.imap_password.as_deref().unwrap_or_default().is_empty())
        {
            return Err(MISSING);
        }
    }
    Ok(())
}

fn snapshot(conn: &Connection, vault: &SecretBox) -> Result<Setup> {
    let server = conn
        .query_row(
            "SELECT value FROM settings WHERE key='sl_base_url'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|_| DATABASE)?
        .map(|s| serde_json::from_str(&s))
        .transpose()
        .map_err(|_| INVALID)?
        .unwrap_or_else(|| db::DEFAULT_SL_BASE.to_string());
    let api_key = db::get_secret(conn, vault, "sl_api_key").ok_or(MISSING)?;
    let mut stmt = conn.prepare("SELECT id,email,from_name,is_default,smtp_host,smtp_port,smtp_tls,smtp_username,
        imap_enabled,imap_host,imap_port,imap_security,imap_login,imap_username FROM accounts ORDER BY id").map_err(|_| DATABASE)?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                Mailbox {
                    email: row.get(1)?,
                    from_name: row.get(2)?,
                    default: row.get(3)?,
                    smtp_host: row.get(4)?,
                    smtp_port: row.get(5)?,
                    smtp_tls: row.get(6)?,
                    smtp_username: row.get(7)?,
                    smtp_password: String::new(),
                    imap_enabled: row.get(8)?,
                    imap_host: row.get(9)?,
                    imap_port: row.get(10)?,
                    imap_security: row.get(11)?,
                    imap_login: row.get(12)?,
                    imap_username: row.get(13)?,
                    imap_password: None,
                    folders: Vec::new(),
                },
            ))
        })
        .map_err(|_| DATABASE)?;
    let mut accounts = Vec::new();
    for row in rows {
        let (id, mut account) = row.map_err(|_| DATABASE)?;
        account.smtp_password =
            db::get_secret(conn, vault, &format!("account_{id}_smtp_password")).ok_or(MISSING)?;
        if account.imap_login == "own" {
            let key = format!("account_{id}_imap_password");
            if conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM secrets WHERE key=?)",
                    [&key],
                    |r| r.get(0),
                )
                .map_err(|_| DATABASE)?
            {
                account.imap_password = Some(db::get_secret(conn, vault, &key).ok_or(MISSING)?);
            }
        }
        account.folders = db::checked_folders(conn, id).map_err(|_| DATABASE)?;
        accounts.push(account);
    }
    let data = Setup {
        server,
        api_key,
        accounts,
    };
    validate(&data)?;
    Ok(data)
}

// The receiver generates 128 random bits. Four extra hex digits catch typing errors.
// This is a random transfer key, never a password or a user-selected PIN.
fn checksum(raw: &str) -> String {
    let digest = Sha256::digest(raw.as_bytes());
    format!("{:02X}{:02X}", digest[0], digest[1])
}
fn new_code() -> String {
    let bytes = URL_SAFE
        .decode(Fernet::generate_key())
        .expect("Fernet generated a base64 key");
    let raw = bytes[..16]
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<String>();
    format!("{}{}", raw, checksum(&raw))
}
fn transfer_key(code: &str) -> Result<Fernet> {
    let clean = code
        .replace([' ', '-', '\n', '\r'], "")
        .to_ascii_uppercase();
    if clean.len() != 36
        || !clean.bytes().all(|c| c.is_ascii_hexdigit())
        || checksum(&clean[..32]) != clean[32..]
    {
        return Err("Check the nine groups of four characters shown on your phone.");
    }
    let key = Sha256::digest(format!("{PREFIX}{}", &clean[..32]).as_bytes());
    Fernet::new(&URL_SAFE.encode(key)).ok_or(INVALID)
}

fn export(conn: &mut Connection, vault: &SecretBox, code: &str) -> Result<String> {
    let key = transfer_key(code)?;
    let tx = conn.transaction().map_err(|_| DATABASE)?;
    let data = snapshot(&tx, vault)?;
    let bytes = serde_json::to_vec(&data).map_err(|_| DATABASE)?;
    let file = format!("{PREFIX}{}", key.encrypt(&bytes));
    if file.len() > LIMIT {
        return Err("These account settings exceed the 1 MiB transfer limit.");
    }
    Ok(file)
}

fn ensure_empty(conn: &Connection) -> Result<()> {
    let used: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts)
        OR EXISTS(SELECT 1 FROM secrets) OR EXISTS(SELECT 1 FROM aliases)
        OR EXISTS(SELECT 1 FROM drafts) OR EXISTS(SELECT 1 FROM sends)
        OR EXISTS(SELECT 1 FROM inbox_messages)
        OR EXISTS(SELECT 1 FROM settings WHERE key IN ('sl_base_url','default_account_id'))",
            [],
            |r| r.get(0),
        )
        .map_err(|_| DATABASE)?;
    if used {
        return Err(
            "This device already has account data. Import is available only during fresh setup.",
        );
    }
    Ok(())
}

fn write_accounts(tx: &Connection, vault: &SecretBox, data: &Setup) -> rusqlite::Result<()> {
    db::set_setting_json(
        tx,
        "sl_base_url",
        &serde_json::Value::String(data.server.clone()).to_string(),
    )?;
    db::put_secret(tx, vault, "sl_api_key", &data.api_key)?;
    for a in &data.accounts {
        tx.execute("INSERT INTO accounts(email,from_name,is_default,smtp_host,smtp_port,smtp_tls,smtp_username,
            imap_enabled,imap_host,imap_port,imap_security,imap_login,imap_username)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", params![a.email,a.from_name,a.default,a.smtp_host,a.smtp_port,a.smtp_tls,
            a.smtp_username,a.imap_enabled,a.imap_host,a.imap_port,a.imap_security,a.imap_login,a.imap_username])?;
        let id = tx.last_insert_rowid();
        if a.default {
            db::set_setting_json(tx, "default_account_id", &id.to_string())?;
        }
        db::put_secret(
            tx,
            vault,
            &format!("account_{id}_smtp_password"),
            &a.smtp_password,
        )?;
        if let Some(pass) = &a.imap_password {
            db::put_secret(tx, vault, &format!("account_{id}_imap_password"), pass)?;
        }
        for name in &a.folders {
            tx.execute(
                "INSERT INTO imap_folders(account_id,name) VALUES (?,?)",
                params![id, name],
            )?;
        }
    }
    Ok(())
}

struct Session {
    key: Fernet,
    started: Instant,
}
#[derive(Default)]
pub struct Receiver(Mutex<Option<Session>>);

impl Receiver {
    fn begin(&self, conn: &Connection) -> Result<String> {
        ensure_empty(conn)?;
        let code = new_code();
        *self.0.lock().map_err(|_| DATABASE)? = Some(Session {
            key: transfer_key(&code)?,
            started: Instant::now(),
        });
        Ok(code)
    }

    fn import(&self, conn: &mut Connection, vault: &SecretBox, file: &str) -> Result<usize> {
        let mut active = self.0.lock().map_err(|_| DATABASE)?;
        let session = active.as_ref().ok_or(EXPIRED)?;
        if session.started.elapsed() >= TTL {
            *active = None;
            return Err(EXPIRED);
        }
        if file.len() > LIMIT {
            return Err(INVALID);
        }
        let token = file.strip_prefix(PREFIX).ok_or(INVALID)?;
        let bytes = session
            .key
            .decrypt_with_ttl(token, TTL.as_secs())
            .map_err(|_| INVALID)?;
        let data: Setup = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        validate(&data)?;
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|_| DATABASE)?;
        ensure_empty(&tx)?;
        write_accounts(&tx, vault, &data).map_err(|_| DATABASE)?;
        // Verify every field and decrypt every newly sealed secret before committing.
        if snapshot(&tx, vault)? != data {
            return Err(DATABASE);
        }
        tx.commit().map_err(|_| DATABASE)?;
        *active = None;
        Ok(data.accounts.len())
    }
}

#[tauri::command]
pub fn begin_transfer(state: State<'_, AppState>, receiver: State<'_, Receiver>) -> Result<String> {
    let conn = state.conn.lock().map_err(|_| DATABASE)?;
    receiver.begin(&conn)
}
#[tauri::command]
pub fn cancel_transfer(receiver: State<'_, Receiver>) -> Result<()> {
    *receiver.0.lock().map_err(|_| DATABASE)? = None;
    Ok(())
}
#[tauri::command]
pub fn import_transfer(
    state: State<'_, AppState>,
    receiver: State<'_, Receiver>,
    file: String,
) -> Result<usize> {
    let mut conn = state.conn.lock().map_err(|_| DATABASE)?;
    receiver.import(&mut conn, &state.secret_box, &file)
}

#[tauri::command]
pub fn export_transfer(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<String> {
    if cfg!(mobile) {
        return Err("Export from the desktop app.");
    }
    let file = {
        let mut conn = state.conn.lock().map_err(|_| DATABASE)?;
        export(&mut conn, &state.secret_box, &code)?
    };
    let error = "Could not save the transfer. Check your Downloads folder.";
    let dir = app.path().download_dir().map_err(|_| error)?;
    let name = format!(
        "AliasMail-{}.aliasmail",
        chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f")
    );
    let path = dir.join(&name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(&path).map_err(|_| error)?;
    if output
        .write_all(file.as_bytes())
        .and_then(|_| output.sync_all())
        .is_err()
    {
        let _ = std::fs::remove_file(&path);
        return Err(error);
    }
    Ok(name)
}

// Pipe mode for local desktop automation. No secret arguments or plaintext output.
#[cfg(desktop)]
pub fn export_pipe(dir: &std::path::Path) -> Result<()> {
    use std::io::{IsTerminal, Read};
    if std::io::stdin().is_terminal() || std::io::stdout().is_terminal() {
        return Err("Use private input and output pipes.");
    }
    let mut code = String::new();
    std::io::stdin()
        .take(128)
        .read_to_string(&mut code)
        .map_err(|_| INVALID)?;
    let mut conn = Connection::open_with_flags(
        dir.join("app.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| DATABASE)?;
    let master = std::fs::read_to_string(dir.join("master.key")).map_err(|_| MISSING)?;
    let vault = SecretBox::new(master.trim());
    let file = export(&mut conn, &vault, &code)?;
    std::io::stdout()
        .write_all(file.as_bytes())
        .map_err(|_| "Failed to write transfer.")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn empty() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        conn
    }
    fn source() -> (Connection, SecretBox) {
        let conn = empty();
        let key = SecretBox::new("desktop-fixture");
        db::set_setting_json(&conn, "sl_base_url", r#""https://relay.example.org""#).unwrap();
        db::put_secret(&conn, &key, "sl_api_key", "example-api-secret").unwrap();
        for id in [9, 17] {
            conn.execute("INSERT INTO accounts (id,email,from_name,is_default,smtp_host,smtp_port,smtp_tls,smtp_username,
                imap_enabled,imap_host,imap_port,imap_security,imap_login,imap_username) VALUES (?,?,'Test',?,'smtp.example.org',587,
                'starttls','sender',1,'imap.example.org',993,'ssl',?,'inbox')",
                params![id,format!("mail{id}@example.org"),id==17,if id==9 {"same"} else {"own"}]).unwrap();
            db::put_secret(
                &conn,
                &key,
                &format!("account_{id}_smtp_password"),
                "example-smtp-secret",
            )
            .unwrap();
        }
        db::put_secret(
            &conn,
            &key,
            "account_17_imap_password",
            "example-imap-secret",
        )
        .unwrap();
        db::save_folder_choice(&conn, 17, "Receipts", true).unwrap();
        conn.execute_batch("INSERT INTO drafts(subject,updated_at) VALUES ('private draft','now');
            INSERT INTO aliases(sl_alias_id,email,synced_at) VALUES(7,'private@example.org','now');").unwrap();
        (conn, key)
    }
    #[test]
    fn settings_only_and_fresh_local_sealing() {
        let (mut src, key) = source();
        src.pragma_update(None, "query_only", true).unwrap();
        let mut dest = empty();
        let phone = SecretBox::new("phone-fixture");
        let receiver = Receiver::default();
        let code = receiver.begin(&dest).unwrap();
        let file = export(&mut src, &key, &code.to_ascii_lowercase()).unwrap();
        assert!(!file.contains("example"));
        let bytes = transfer_key(&code)
            .unwrap()
            .decrypt(file.strip_prefix(PREFIX).unwrap())
            .unwrap();
        let content = std::str::from_utf8(&bytes).unwrap();
        assert!(!content.contains("private") && !content.contains("desktop-fixture"));
        assert_eq!(receiver.import(&mut dest, &phone, &file), Ok(2));
        assert!(snapshot(&src, &key).unwrap() == snapshot(&dest, &phone).unwrap());
        assert_eq!(
            db::get_setting_json(&dest, "default_account_id").as_deref(),
            Some("2")
        );
        assert!(db::get_secret(&dest, &key, "sl_api_key").is_none());
        assert!(db::get_secret(&dest, &phone, "account_1_imap_password").is_none());
        assert!(db::get_secret(&dest, &phone, "account_2_imap_password").is_some());
        assert_eq!(receiver.import(&mut dest, &phone, &file), Err(EXPIRED));
        assert!(receiver.begin(&dest).is_err());
    }
    #[test]
    fn tamper_expiry_and_wrong_session_fail_closed() {
        let (mut src, key) = source();
        let mut dest = empty();
        let receiver = Receiver::default();
        let code = receiver.begin(&dest).unwrap();
        let file = export(&mut src, &key, &code).unwrap();
        let mut changed = file.clone();
        changed.replace_range(68..69, if &file[68..69] == "X" { "Y" } else { "X" });
        for bad in [&changed, &"x".repeat(LIMIT + 1), &"other".to_string()] {
            assert_eq!(receiver.import(&mut dest, &key, bad), Err(INVALID));
        }
        receiver.begin(&dest).unwrap();
        assert_eq!(receiver.import(&mut dest, &key, &file), Err(INVALID));
        receiver.0.lock().unwrap().as_mut().unwrap().started -= TTL;
        assert_eq!(receiver.import(&mut dest, &key, &file), Err(EXPIRED));
        ensure_empty(&dest).unwrap();
    }
    #[test]
    fn conflict_and_mid_write_failure_preserve_destination() {
        let (mut src, key) = source();
        let mut dest = empty();
        let receiver = Receiver::default();
        let code = receiver.begin(&dest).unwrap();
        let file = export(&mut src, &key, &code).unwrap();
        dest.execute_batch("CREATE TRIGGER stop_import BEFORE INSERT ON accounts WHEN NEW.is_default=1 BEGIN SELECT RAISE(ABORT,'conflict'); END;").unwrap();
        assert_eq!(receiver.import(&mut dest, &key, &file), Err(DATABASE));
        ensure_empty(&dest).unwrap();
        db::put_secret(&dest, &key, "sl_api_key", "already here").unwrap();
        assert!(receiver.import(&mut dest, &key, &file).is_err());
        assert_eq!(
            db::get_secret(&dest, &key, "sl_api_key").as_deref(),
            Some("already here")
        );
    }
    #[test]
    fn no_partial_or_insecure_export() {
        let (mut src, key) = source();
        let code = new_code();
        assert!(export(&mut src, &key, "short").is_err());
        assert!(export(&mut src, &SecretBox::new("wrong"), &code).is_err());
        src.execute_batch("UPDATE accounts SET smtp_tls='none'")
            .unwrap();
        assert!(export(&mut src, &key, &code).is_err());
        src.execute_batch("UPDATE accounts SET smtp_tls='ssl'; DELETE FROM secrets WHERE key='account_17_imap_password'").unwrap();
        assert_eq!(export(&mut src, &key, &code), Err(MISSING));
    }
}
