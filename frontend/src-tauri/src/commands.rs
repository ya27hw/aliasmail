use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;
use crate::html_check;
use crate::simplelogin;
use crate::smtp;
use crate::imap_sync;

#[tauri::command]
pub fn get_session() -> Result<Value, String> {
    Ok(json!({ "authenticated": true }))
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<Settings, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let sl_base_url = get_setting_json(&conn, "sl_base_url")
        .and_then(|v| serde_json::from_str::<String>(&v).ok())
        .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());

    let default_account_id = get_setting_json(&conn, "default_account_id")
        .and_then(|v| serde_json::from_str::<Option<i64>>(&v).ok())
        .flatten();

    let sl_api_key_set = has_secret(&conn, "sl_api_key");
    let preferences = get_setting_json(&conn, "preferences")
        .and_then(|v| serde_json::from_str::<Value>(&v).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}));

    Ok(Settings {
        sl_base_url,
        sl_api_key_set,
        default_account_id,
        preferences,
    })
}

#[tauri::command]
pub fn save_settings(body: Value, state: State<'_, AppState>) -> Result<Settings, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    if let Some(base_url) = body.get("sl_base_url").and_then(|v| v.as_str()) {
        simplelogin::check_address(base_url)?;
        let current_base = get_setting_json(&conn, "sl_base_url")
            .and_then(|v| serde_json::from_str::<String>(&v).ok())
            .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());
        if current_base != base_url {
            delete_secret(&conn, "sl_api_key").map_err(|e| e.to_string())?;
        }
        set_setting_json(&conn, "sl_base_url", &serde_json::to_string(base_url).unwrap())
            .map_err(|e| e.to_string())?;
    }

    if let Some(def_acct) = body.get("default_account_id") {
        let val: Option<i64> = serde_json::from_value(def_acct.clone()).unwrap_or(None);
        set_setting_json(&conn, "default_account_id", &serde_json::to_string(&val).unwrap())
            .map_err(|e| e.to_string())?;
    }

    if let Some(prefs) = body.get("preferences") {
        let text = preferences_json(prefs)?;
        set_setting_json(&conn, "preferences", &text).map_err(|e| e.to_string())?;
    }

    drop(conn);
    get_settings(state)
}

#[tauri::command]
pub fn put_secret(name: String, value: String, state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::put_secret(&conn, &state.secret_box, &name, &value).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_simplelogin(state: State<'_, AppState>) -> Result<Value, String> {
    let (base_url, api_key) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let base = get_setting_json(&conn, "sl_base_url")
            .and_then(|v| serde_json::from_str::<String>(&v).ok())
            .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());
        let key = get_secret(&conn, &state.secret_box, "sl_api_key")
            .ok_or_else(|| "SimpleLogin API key not set".to_string())?;
        (base, key)
    };

    match simplelogin::test_api_key(&base_url, &api_key).await {
        Ok(detail) => Ok(json!({ "ok": true, "detail": detail })),
        Err(e) => Ok(json!({ "ok": false, "detail": e })),
    }
}

#[tauri::command]
pub async fn sync_aliases(state: State<'_, AppState>) -> Result<Value, String> {
    let (base_url, api_key) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let base = get_setting_json(&conn, "sl_base_url")
            .and_then(|v| serde_json::from_str::<String>(&v).ok())
            .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());
        let key = get_secret(&conn, &state.secret_box, "sl_api_key")
            .ok_or_else(|| "SimpleLogin API key not set".to_string())?;
        (base, key)
    };

    let aliases = simplelogin::fetch_all_aliases(&base_url, &api_key).await?;

    let (synced, disabled) = {
        let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
        simplelogin::save_aliases(&mut conn, &aliases)?
    };

    Ok(json!({ "synced": synced, "disabled": disabled }))
}

// The SimpleLogin address saved in the settings, or SimpleLogin's own when none was saved.
fn saved_sl_base(conn: &Connection) -> String {
    get_setting_json(conn, "sl_base_url")
        .and_then(|v| serde_json::from_str::<String>(&v).ok())
        .unwrap_or_else(|| DEFAULT_SL_BASE.to_string())
}

/// Creates a random alias with SimpleLogin, using the saved API key and the saved SimpleLogin address, and stores it with
/// the other aliases. It does nothing at all, and sends nothing, when no key is saved. `client` is passed in so a test can
/// point it at a local server.
pub async fn create_alias_for(state: &AppState, client: &reqwest::Client, note: Option<String>) -> Result<Alias, String> {
    // The key is looked up first, and the lock is let go before the network is used.
    let (base_url, api_key) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let key = get_secret(&conn, &state.secret_box, "sl_api_key")
            .filter(|key| !key.trim().is_empty())
            .ok_or_else(|| "SimpleLogin API key not set".to_string())?;
        (saved_sl_base(&conn), key)
    };

    #[cfg(not(test))]
    simplelogin::check_address(&base_url)?;
    let created = simplelogin::create_random_alias(client, &base_url, api_key.trim(), note.as_deref()).await?;
    let id = created.get("id").and_then(Value::as_i64).unwrap_or(0);

    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    simplelogin::save_aliases(&mut conn, std::slice::from_ref(&created))?;
    simplelogin::stored_alias(&conn, id)
}

/// Creates a new random alias with SimpleLogin and returns it. This is a live call, made only when the user asks for a
/// new alias.
#[tauri::command]
pub async fn create_alias(note: Option<String>, state: State<'_, AppState>) -> Result<Alias, String> {
    create_alias_for(&state, &simplelogin::api_client(DEFAULT_SL_BASE)?, note).await
}

/// The enabled aliases to offer for a recipient, best first, each with the reason it is offered.
#[tauri::command]
pub fn alias_suggestions(recipient: String, state: State<'_, AppState>) -> Result<Vec<AliasSuggestion>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::alias_suggestions(&conn, &recipient).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_aliases(state: State<'_, AppState>) -> Result<Vec<Alias>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT sl_alias_id, email, enabled, synced_at FROM aliases ORDER BY email ASC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            Ok(Alias {
                sl_alias_id: r.get(0)?,
                email: r.get(1)?,
                enabled: r.get::<_, i64>(2)? == 1,
                synced_at: r.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    Ok(rows)
}

#[tauri::command]
pub fn patch_alias(id: i64, enabled: bool, state: State<'_, AppState>) -> Result<Alias, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let affected = conn
        .execute("UPDATE aliases SET enabled = ? WHERE sl_alias_id = ?", params![if enabled { 1 } else { 0 }, id])
        .map_err(|e| e.to_string())?;

    if affected == 0 {
        return Err("Alias not found".to_string());
    }

    conn.query_row(
        "SELECT sl_alias_id, email, enabled, synced_at FROM aliases WHERE sl_alias_id = ?",
        params![id],
        |r| {
            Ok(Alias {
                sl_alias_id: r.get(0)?,
                email: r.get(1)?,
                enabled: r.get::<_, i64>(2)? == 1,
                synced_at: r.get(3)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_accounts(state: State<'_, AppState>) -> Result<Vec<Account>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT a.id, a.email, a.from_name, a.is_default, a.smtp_host, a.smtp_port, a.smtp_tls, a.smtp_username,
                    a.imap_enabled, a.imap_host, a.imap_port, a.imap_security, a.imap_login, a.imap_username,
                    COALESCE(s.last_checked, ''), COALESCE(s.last_error, '')
             FROM accounts a
             LEFT JOIN imap_state s ON s.account_id = a.id
             ORDER BY a.id ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            let id: i64 = r.get(0)?;
            let smtp_key = format!("account_{}_smtp_password", id);
            let imap_key = format!("account_{}_imap_password", id);
            let smtp_password_set = has_secret(&conn, &smtp_key);
            let imap_password_set = has_secret(&conn, &imap_key);

            let port: i64 = r.get(5)?;
            let imap_port: i64 = r.get(10)?;

            Ok(Account {
                id,
                email: r.get(1)?,
                from_name: r.get(2)?,
                is_default: r.get::<_, i64>(3)? == 1,
                smtp: SmtpConfig {
                    host: r.get(4)?,
                    port: port as u16,
                    tls: r.get(6)?,
                    username: r.get(7)?,
                },
                imap: ImapConfig {
                    enabled: r.get::<_, i64>(8)? == 1,
                    host: r.get(9)?,
                    port: imap_port as u16,
                    security: r.get(11)?,
                    login: r.get(12)?,
                    username: r.get(13)?,
                },
                smtp_password_set,
                imap_password_set,
                last_test: None,
                imap_last_checked: r.get(14)?,
                imap_last_error: r.get(15)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    Ok(rows)
}

#[tauri::command]
pub fn create_account(body: AccountBody, state: State<'_, AppState>) -> Result<Account, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let is_first: i64 = conn.query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0)).unwrap_or(0);
    let is_default = if is_first == 0 { 1 } else { 0 };

    conn.execute(
        "INSERT INTO accounts (email, from_name, is_default, smtp_host, smtp_port, smtp_tls, smtp_username,
                               imap_enabled, imap_host, imap_port, imap_security, imap_login, imap_username)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            body.email,
            body.from_name,
            is_default,
            body.smtp.host,
            body.smtp.port,
            body.smtp.tls,
            body.smtp.username,
            if body.imap.enabled { 1 } else { 0 },
            body.imap.host,
            body.imap.port,
            body.imap.security,
            body.imap.login,
            body.imap.username,
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    drop(conn);
    let accounts = get_accounts(state)?;
    accounts.into_iter().find(|a| a.id == id).ok_or_else(|| "Account not found after insert".to_string())
}

#[tauri::command]
pub fn update_account(id: i64, body: Value, state: State<'_, AppState>) -> Result<Account, String> {
    {
        let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
        apply_account_update(&mut conn, id, &body)?;
    }
    let accounts = get_accounts(state)?;
    accounts.into_iter().find(|a| a.id == id).ok_or_else(|| "Account not found".to_string())
}

#[tauri::command]
pub fn delete_account(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM accounts WHERE id = ?", params![id]).map_err(|e| e.to_string())?;
    let _ = delete_secret(&conn, &format!("account_{}_smtp_password", id));
    let _ = delete_secret(&conn, &format!("account_{}_imap_password", id));
    Ok(())
}

#[tauri::command]
pub async fn test_smtp(id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    let (smtp_cfg, pass) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let row = conn.query_row(
            "SELECT smtp_host, smtp_port, smtp_tls, smtp_username FROM accounts WHERE id = ?",
            params![id],
            |r| {
                let port: i64 = r.get(1)?;
                Ok((
                    r.get::<_, String>(0)?,
                    port as u16,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        ).map_err(|e| e.to_string())?;

        let pass = get_secret(&conn, &state.secret_box, &format!("account_{}_smtp_password", id)).unwrap_or_default();
        (row, pass)
    };

    match smtp::test_smtp(&smtp_cfg.0, smtp_cfg.1, &smtp_cfg.2, &smtp_cfg.3, &pass) {
        Ok(msg) => Ok(json!({ "ok": true, "detail": msg, "warning": "" })),
        Err(e) => Ok(json!({ "ok": false, "detail": e, "warning": "" })),
    }
}

#[tauri::command]
pub async fn test_imap(id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    let login = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        imap_login(&conn, &state.secret_box, id)?
    };
    match imap_sync::test_imap(&login.host, login.port, &login.security, &login.username, &login.password) {
        Ok((total, detail)) => Ok(json!({ "ok": true, "detail": detail, "total_messages": total, "warning": "" })),
        Err(e) => Ok(json!({ "ok": false, "detail": e, "total_messages": 0, "warning": "" })),
    }
}

fn require_enabled_alias(conn: &Connection, id: i64) -> Result<(), String> {
    let enabled: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM aliases WHERE sl_alias_id=? AND enabled=1)",
        [id], |row| row.get(0),
    ).map_err(|e| e.to_string())?;
    if enabled { Ok(()) } else { Err("Choose an available alias in Send as.".into()) }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn resolve_recipient(
    sl_alias_id: i64,
    address: String,
    state: State<'_, AppState>,
) -> Result<Resolved, String> {
    let (base_url, api_key) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        require_enabled_alias(&conn, sl_alias_id)?;
        let base = get_setting_json(&conn, "sl_base_url")
            .and_then(|v| serde_json::from_str::<String>(&v).ok())
            .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());
        let key = get_secret(&conn, &state.secret_box, "sl_api_key")
            .ok_or_else(|| "SimpleLogin API key not configured".to_string())?;
        (base, key)
    };

    let (_contact_id, reverse_alias, existed) = simplelogin::ensure_contact(&base_url, &api_key, sl_alias_id, &address, "").await?;

    Ok(Resolved {
        address,
        reverse_alias_address: reverse_alias,
        reused: existed,
    })
}

// A person an outgoing message is sent to, before SimpleLogin gives the address it is delivered to.
#[derive(Debug)]
struct Person {
    kind: &'static str,
    name: String,
    address: String,
}

/// The people an outgoing message goes to, To first, then Cc, then Bcc. An address listed twice goes out once, in the first
/// place it appears. There must be at least one To address, and every address must have an @.
fn recipients_of(body: &Value) -> Result<Vec<Person>, String> {
    let mut people: Vec<Person> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (key, kind) in [("to", "to"), ("cc", "cc"), ("bcc", "bcc")] {
        for entry in body.get(key).and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            let text = entry.as_str().unwrap_or("").trim();
            if text.is_empty() {
                continue;
            }
            let (name, address) = split_mailbox(text);
            if !address.contains('@') {
                return Err(format!("This address is not valid: {}", address));
            }
            if seen.insert(address.to_lowercase()) {
                people.push(Person { kind, name: name.to_string(), address: address.to_string() });
            }
        }
    }
    if !people.iter().any(|person| person.kind == "to") {
        return Err("Add at least one recipient.".to_string());
    }
    Ok(people)
}

// A person with the reverse alias SimpleLogin gave them, ready to send to.
struct Reached {
    kind: &'static str,
    name: String,
    address: String,
    reverse: String,
}

fn addressees_of<'a>(reached: &'a [Reached], kind: &str) -> Vec<smtp::Addressee<'a>> {
    reached
        .iter()
        .filter(|r| r.kind == kind)
        .map(|r| smtp::Addressee { name: &r.name, address: &r.reverse })
        .collect()
}

#[tauri::command]
pub async fn send_email(body: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let account_id = body.get("account_id").and_then(|v| v.as_i64()).ok_or("Missing account_id")?;
    let sl_alias_id = body.get("sl_alias_id").and_then(|v| v.as_i64()).ok_or("Missing sl_alias_id")?;
    let subject = body.get("subject").and_then(|v| v.as_str()).unwrap_or("");
    let email_body = body.get("body").and_then(|v| v.as_str()).unwrap_or("");
    // The HTML part is optional. When it is there, the message goes out as text and HTML. What the rules refuse is refused
    // here, before SimpleLogin or the mail server hear anything about the message.
    let body_html = body.get("body_html").and_then(|v| v.as_str()).unwrap_or("");
    html_check::check_outgoing_html(body_html)?;

    let people = recipients_of(&body)?;

    let (base_url, api_key, account, password) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        require_enabled_alias(&conn, sl_alias_id)?;
        let base = get_setting_json(&conn, "sl_base_url")
            .and_then(|v| serde_json::from_str::<String>(&v).ok())
            .unwrap_or_else(|| DEFAULT_SL_BASE.to_string());
        let key = get_secret(&conn, &state.secret_box, "sl_api_key").ok_or("Replace your SimpleLogin key in Aliases.")?;
        let pass = get_secret(&conn, &state.secret_box, &format!("account_{}_smtp_password", account_id)).unwrap_or_default();

        let row = conn.query_row(
            "SELECT email, from_name, smtp_host, smtp_port, smtp_tls, smtp_username FROM accounts WHERE id = ?",
            params![account_id],
            |r| {
                let port: i64 = r.get(3)?;
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    port as u16,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            },
        ).map_err(|e| e.to_string())?;

        (base, key, row, pass)
    };

    // Each person gets their own reverse alias from SimpleLogin, and the mail reaches them through it. The aliases are asked
    // for in the order the people are listed, To first.
    let mut reached = Vec::new();
    for person in &people {
        let (_contact_id, reverse_alias, _) =
            simplelogin::ensure_contact(&base_url, &api_key, sl_alias_id, &person.address, "").await?;
        reached.push(Reached {
            kind: person.kind,
            name: person.name.clone(),
            address: person.address.clone(),
            reverse: reverse_alias,
        });
    }

    let insecure = account.4 == "none";
    let smtp_cfg = smtp::SmtpSendConfig {
        host: account.2,
        port: account.3,
        tls: account.4,
        username: account.5,
    };
    let msg_id = smtp::send_message(
        &smtp_cfg,
        &password,
        &account.0,
        &account.1,
        &addressees_of(&reached, "to"),
        &addressees_of(&reached, "cc"),
        &addressees_of(&reached, "bcc"),
        subject,
        email_body,
        body_html,
    )?;

    // The send is recorded with the Message-ID it went out with and with every person it went to. Replies are tied to the
    // send through the ID, and the alias suggestions read the recipients.
    let now = chrono::Utc::now().to_rfc3339();
    let recipients: Vec<NewRecipient> = reached
        .iter()
        .map(|r| NewRecipient {
            kind: r.kind,
            name: &r.name,
            email: &r.address,
            reverse_alias_address: &r.reverse,
        })
        .collect();
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    let send_id = record_send(
        &mut conn,
        &NewSend {
            insecure,
            created_at: &now,
            sl_alias_id,
            subject,
            body: email_body,
            account_id,
            from_address: &account.0,
            message_id: &msg_id,
            recipients: &recipients,
        },
    )
    .map_err(|e| e.to_string())?;

    let shown: Vec<Value> = reached
        .iter()
        .map(|r| json!({ "kind": r.kind, "name": r.name, "email": r.address, "reverse_alias_address": r.reverse, "error": "" }))
        .collect();
    Ok(json!({ "send_id": send_id, "status": "sent", "insecure": insecure, "recipients": shown }))
}

#[tauri::command]
pub fn get_sends(limit: Option<usize>, state: State<'_, AppState>) -> Result<Vec<SendRecord>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let lim = limit.unwrap_or(50) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT s.id, s.created_at, s.sl_alias_id, a.email, s.subject, s.body, s.status, s.error, s.insecure, s.account_id, s.from_address, s.message_id
             FROM sends s
             LEFT JOIN aliases a ON a.sl_alias_id = s.sl_alias_id
             ORDER BY s.id DESC
             LIMIT ?",
        )
        .map_err(|e| e.to_string())?;

    let mut rows: Vec<SendRecord> = stmt
        .query_map(params![lim], |r| {
            let id: i64 = r.get(0)?;
            Ok(SendRecord {
                id,
                created_at: r.get(1)?,
                sl_alias_id: r.get(2)?,
                alias_email: r.get(3)?,
                subject: r.get(4)?,
                body: r.get(5)?,
                status: r.get(6)?,
                error: r.get(7)?,
                insecure: r.get::<_, i64>(8)? == 1,
                account_id: r.get(9)?,
                from_address: r.get(10)?,
                message_id: r.get(11)?,
                recipients: vec![],
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    // The people each message went to. Sends made before they were recorded have none.
    for row in &mut rows {
        row.recipients = send_recipients(&conn, row.id).map_err(|e| e.to_string())?;
    }

    Ok(rows)
}

#[tauri::command]
pub fn get_inbox(limit: Option<usize>, state: State<'_, AppState>) -> Result<Vec<MailRow>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    list_inbox(&conn, limit.unwrap_or(50) as i64)
}

#[tauri::command]
pub fn get_message(id: i64, state: State<'_, AppState>) -> Result<MailMessage, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    read_message(&conn, id)
}

#[tauri::command]
pub async fn restore_inline_images(id: i64, state: State<'_, AppState>) -> Result<String, String> {
    let (login, folder, validity, uid, original) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let (account, folder, validity, uid, html): (i64, String, u32, u32, String) = conn.query_row(
            "SELECT account_id, folder, uidvalidity, uid, body_html FROM inbox_messages
             WHERE id = ? AND account_id IN (SELECT id FROM accounts WHERE imap_enabled = 1)",
            [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        ).map_err(|e| e.to_string())?;
        (imap_login(&conn, &state.secret_box, account)?, folder, validity, uid, html)
    };
    let updated = imap_sync::restore_images(
        &login.host, login.port, &login.security, &login.username, &login.password,
        &folder, validity, uid, &original,
    )?;
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let changed = conn.execute(
        "UPDATE inbox_messages SET body_html = ? WHERE id = ? AND folder = ? AND uidvalidity = ? AND uid = ? AND body_html = ?",
        params![updated, id, folder, validity, uid, original],
    ).map_err(|e| e.to_string())?;
    if changed != 1 { return Err("This message changed. Reopen it to try again.".to_string()); }
    Ok(updated)
}

/// Stars or unstars a message. This changes this app's database only. The mail server is never told, so the star is not
/// a flag on the server and it does not appear in any other mail program.
#[tauri::command]
pub fn set_message_starred(id: i64, starred: bool, state: State<'_, AppState>) -> Result<Value, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    set_starred(&conn, id, starred)?;
    Ok(json!({ "id": id, "starred": starred }))
}

/// The conversation that the inbox message `id` belongs to, oldest first. It reads the local database only.
#[tauri::command]
pub fn get_thread(id: i64, state: State<'_, AppState>) -> Result<Vec<ThreadItem>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::thread::get_thread(&conn, id)
}

/// Every draft, the most recently saved first.
#[tauri::command]
pub fn list_drafts(state: State<'_, AppState>) -> Result<Vec<Draft>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::list_drafts(&conn).map_err(|e| e.to_string())
}

/// Saves a draft in the local database. No id makes a new draft. An id updates that draft, or fails if there is none.
/// Drafts never go to the mail server.
#[tauri::command]
pub fn save_draft(draft: DraftInput, state: State<'_, AppState>) -> Result<Draft, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::save_draft(&conn, &draft, &chrono::Utc::now().to_rfc3339())
}

#[tauri::command]
pub fn delete_draft(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::delete_draft(&conn, id).map_err(|e| e.to_string())
}

/// How much the app keeps: the size of the database file, and how many messages and drafts are in it.
#[tauri::command]
pub fn storage_usage(state: State<'_, AppState>) -> Result<StorageUsage, String> {
    let database_bytes = std::fs::metadata(&state.db_path).map_or(0, |meta| meta.len() as i64);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::storage_usage(&conn, database_bytes).map_err(|e| e.to_string())
}

// The read flag goes to the server first, in the message's own folder. The stored flag changes only once the server has
// accepted it, so the app and the server never disagree about a message the owner has opened.
#[tauri::command]
pub async fn set_message_seen(id: i64, seen: bool, state: State<'_, AppState>) -> Result<Value, String> {
    // Held for the whole change, so a check that is running cannot write its older read state over this one.
    let _check = state.check_lock.lock().map_err(|e| e.to_string())?;
    let (login, folder, uidvalidity, uid) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let (account_id, folder, uidvalidity, uid): (i64, String, i64, i64) = conn
            .query_row(
                "SELECT account_id, folder, uidvalidity, uid FROM inbox_messages WHERE id = ?",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| e.to_string())?;
        (imap_login(&conn, &state.secret_box, account_id)?, folder, uidvalidity as u32, uid as u32)
    };
    imap_sync::set_seen_on_server(
        &login.host,
        login.port,
        &login.security,
        &login.username,
        &login.password,
        &folder,
        uidvalidity,
        uid,
        seen,
    )?;
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("UPDATE inbox_messages SET seen = ? WHERE id = ?", params![i64::from(seen), id])
        .map_err(|e| e.to_string())?;
    Ok(json!({ "id": id, "seen": seen }))
}

/// Moves a message to the archive, the trash, the spam folder or a folder the owner picks. The copy the message stands for
/// moves on the mail server, and the message leaves the app's list. It shows again when its new folder is checked.
#[tauri::command]
pub async fn move_message(id: i64, target: imap_sync::MoveTarget, state: State<'_, AppState>) -> Result<Value, String> {
    // Held for the whole move, so a check cannot store the message again while it is on its way.
    let _check = state.check_lock.lock().map_err(|e| e.to_string())?;
    let (login, folder, uidvalidity, uid) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let (account_id, folder, uidvalidity, uid): (i64, String, i64, i64) = conn
            .query_row(
                "SELECT account_id, folder, uidvalidity, uid FROM inbox_messages WHERE id = ?",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| e.to_string())?;
        (imap_login(&conn, &state.secret_box, account_id)?, folder, uidvalidity as u32, uid as u32)
    };
    let moved_to = imap_sync::move_on_server(
        &login.host,
        login.port,
        &login.security,
        &login.username,
        &login.password,
        &folder,
        uidvalidity,
        uid,
        &target,
    )?;
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    remove_moved_message(&conn, id).map_err(|e| e.to_string())?;
    Ok(json!({ "id": id, "moved_to": moved_to }))
}

// The IMAP settings and password an account reads mail with.
struct ImapLogin {
    host: String,
    port: u16,
    security: String,
    username: String,
    password: String,
}

fn imap_login(conn: &Connection, secret_box: &crate::crypto::SecretBox, account_id: i64) -> Result<ImapLogin, String> {
    let (host, port, security, username, mode): (String, i64, String, String, String) = conn
        .query_row(
            "SELECT imap_host, imap_port, imap_security,
                    CASE WHEN imap_login = 'same' THEN smtp_username ELSE imap_username END, imap_login
             FROM accounts WHERE id = ? AND imap_enabled = 1",
            params![account_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| "Enable receiving for this mailbox in Accounts.".to_string())?;
    let side = if mode == "same" { "smtp" } else { "imap" };
    let password = get_secret(conn, secret_box, &format!("account_{account_id}_{side}_password"))
        .ok_or("Enter the mailbox password in Accounts before checking mail.")?;
    Ok(ImapLogin {
        host,
        port: port as u16,
        security,
        username,
        password,
    })
}

// One check of an account's checked folders. The database is read and written under the lock, and the network is used
// without it, so the rest of the app keeps working during a check. A folder that fails does not stop the others.
fn pull_and_store(state: &AppState, account_id: i64) -> Result<usize, String> {
    let (login, stored) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let login = imap_login(&conn, &state.secret_box, account_id)?;
        let mut stored = Vec::new();
        for folder in checked_folders(&conn, account_id).map_err(|e| e.to_string())? {
            let known = imap_sync::stored_uids(&conn, account_id, &folder).map_err(|e| e.to_string())?;
            stored.push((folder, known));
        }
        (login, stored)
    };
    let pulls = imap_sync::fetch_folders(&login.host, login.port, &login.security, &login.username, &login.password, &stored)?;
    let mut found = Vec::new();
    let mut errors = Vec::new();
    for pull in pulls {
        match pull.result {
            Ok(folder) => found.push(folder),
            Err(error) => errors.push(format!("{}: {}", pull.folder, error)),
        }
    }
    let new_count = {
        let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
        imap_sync::store_pulls(&mut conn, account_id, &found)?
    };
    if errors.is_empty() {
        Ok(new_count)
    } else {
        Err(errors.join(" "))
    }
}

// Runs one check and records its outcome, so the Accounts page shows when mail was last checked and what went wrong.
fn check_account(state: &AppState, account_id: i64) -> Result<usize, String> {
    // One check at a time. The database lock is taken inside, never before this one.
    let _check = state.check_lock.lock().map_err(|e| e.to_string())?;
    let outcome = pull_and_store(state, account_id);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    let _ = match &outcome {
        Ok(_) => conn.execute(
            "INSERT INTO imap_state (account_id, last_checked, last_error) VALUES (?, ?, '')
             ON CONFLICT(account_id) DO UPDATE SET last_checked = excluded.last_checked, last_error = ''",
            params![account_id, now],
        ),
        Err(error) => conn.execute(
            "INSERT INTO imap_state (account_id, last_error) VALUES (?, ?)
             ON CONFLICT(account_id) DO UPDATE SET last_error = excluded.last_error",
            params![account_id, error],
        ),
    };
    outcome
}

#[tauri::command]
pub async fn check_inbox(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let accounts: Vec<(i64, String)> = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, email FROM accounts WHERE imap_enabled = 1")
            .map_err(|e| e.to_string())?;
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect()
    };

    let mut results = Vec::new();
    for (id, email) in accounts {
        let result = match check_account(&state, id) {
            Ok(new_count) => json!({ "account_email": email, "ok": true, "new_count": new_count, "reset": false, "error": "" }),
            Err(error) => json!({ "account_email": email, "ok": false, "new_count": 0, "reset": false, "error": error }),
        };
        results.push(result);
    }

    Ok(results)
}

// One folder of an account, as the Settings page lists it.
#[derive(Debug, Serialize)]
pub struct FolderChoice {
    pub name: String,
    pub special_use: String,
    pub checked: bool,
}

#[tauri::command]
pub async fn list_folders(account_id: i64, state: State<'_, AppState>) -> Result<Vec<FolderChoice>, String> {
    let (login, checked) = {
        let conn = state.conn.lock().map_err(|e| e.to_string())?;
        let login = imap_login(&conn, &state.secret_box, account_id)?;
        (login, checked_folders(&conn, account_id).map_err(|e| e.to_string())?)
    };
    let folders = imap_sync::list_folders(&login.host, login.port, &login.security, &login.username, &login.password)?;
    Ok(folders
        .into_iter()
        .map(|folder| FolderChoice {
            checked: checked.contains(&folder.name),
            name: folder.name,
            special_use: folder.special_use,
        })
        .collect())
}

#[tauri::command]
pub fn set_folder_checked(account_id: i64, name: String, checked: bool, state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    save_folder_choice(&conn, account_id, &name, checked)
}

#[tauri::command]
pub fn get_devices() -> Result<Vec<Value>, String> {
    Ok(vec![])
}

#[tauri::command]
pub fn revoke_device(_id: i64) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::SecretBox;
    use crate::test_support::fake_http;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::time::Duration;

    fn state() -> AppState {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        AppState {
            conn: Mutex::new(conn),
            check_lock: Mutex::new(()),
            secret_box: SecretBox::new("test-key-for-commands"),
            db_path: PathBuf::from("/does/not/exist/app.db"),
        }
    }

    #[test]
    fn unavailable_alias_cannot_be_used_for_delivery() {
        let state = state();
        let conn = state.conn.lock().unwrap();
        assert!(require_enabled_alias(&conn, 7).is_err());
        conn.execute("INSERT INTO aliases (sl_alias_id,email,enabled,synced_at) VALUES (7,'a@example.org',0,'')", []).unwrap();
        assert!(require_enabled_alias(&conn, 7).is_err());
        conn.execute("UPDATE aliases SET enabled=1", []).unwrap();
        assert!(require_enabled_alias(&conn, 7).is_ok());
    }

    // Saves the key and points the app at a SimpleLogin address, as the Settings page would.
    fn save_sl(state: &AppState, base_url: &str, key: &str) {
        let conn = state.conn.lock().unwrap();
        crate::db::put_secret(&conn, &state.secret_box, "sl_api_key", key).unwrap();
        set_setting_json(&conn, "sl_base_url", &serde_json::to_string(base_url).unwrap()).unwrap();
    }

    fn local_client() -> reqwest::Client {
        reqwest::Client::builder().no_proxy().build().unwrap()
    }

    fn alias_count(state: &AppState) -> i64 {
        state.conn.lock().unwrap().query_row("SELECT COUNT(*) FROM aliases", [], |r| r.get(0)).unwrap()
    }

    const CREATED: &str = r#"{"alias": "quiet_river123@sl.example", "id": 4242, "email": "quiet_river123@sl.example",
        "enabled": true, "note": "For the dentist", "mailboxes": [{"id": 1, "email": "me@example.org"}]}"#;

    #[test]
    fn recipients_are_listed_to_then_cc_then_bcc_and_each_address_goes_once() {
        let people = recipients_of(&json!({
            "to": ["Mom <mom@example.org>", "dad@example.org"],
            "cc": ["MOM@example.org", "sis@example.org"],
            "bcc": ["bro@example.org", "dad@example.org"],
        }))
        .unwrap();
        let shown: Vec<(&str, &str, &str)> = people.iter().map(|p| (p.kind, p.name.as_str(), p.address.as_str())).collect();
        assert_eq!(
            shown,
            vec![
                ("to", "Mom", "mom@example.org"),
                ("to", "", "dad@example.org"),
                ("cc", "", "sis@example.org"),
                ("bcc", "", "bro@example.org"),
            ]
        );
    }

    #[test]
    fn a_send_needs_a_to_address_and_every_address_needs_an_at_sign() {
        assert_eq!(recipients_of(&json!({ "cc": ["sis@example.org"] })).unwrap_err(), "Add at least one recipient.");
        assert!(recipients_of(&json!({ "to": ["not-an-address"] })).unwrap_err().contains("not valid"));
        assert!(recipients_of(&json!({ "to": ["a@example.org"], "bcc": ["broken"] })).is_err());
    }

    #[tokio::test]
    async fn creating_an_alias_does_nothing_when_no_key_is_saved() {
        let server = fake_http(201, CREATED);
        let state = state();
        // Only the address is saved. There is no key.
        {
            let conn = state.conn.lock().unwrap();
            set_setting_json(&conn, "sl_base_url", &serde_json::to_string(&server.base_url).unwrap()).unwrap();
        }
        let error = create_alias_for(&state, &local_client(), Some("note".to_string())).await.unwrap_err();
        assert_eq!(error, "SimpleLogin API key not set");
        assert!(server.requests.recv_timeout(Duration::from_millis(300)).is_err(), "nothing may be sent without a key");
        assert_eq!(alias_count(&state), 0);
    }

    #[tokio::test]
    async fn a_saved_key_that_is_blank_counts_as_no_key() {
        let server = fake_http(201, CREATED);
        let state = state();
        save_sl(&state, &server.base_url, "   ");
        let error = create_alias_for(&state, &local_client(), None).await.unwrap_err();
        assert_eq!(error, "SimpleLogin API key not set");
        assert!(server.requests.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[tokio::test]
    async fn a_created_alias_is_sent_with_the_saved_key_and_stored_and_returned() {
        let server = fake_http(201, CREATED);
        let state = state();
        save_sl(&state, &server.base_url, "test-key-123");
        let alias = create_alias_for(&state, &local_client(), Some("For the dentist".to_string())).await.unwrap();

        assert_eq!((alias.sl_alias_id, alias.email.as_str(), alias.enabled), (4242, "quiet_river123@sl.example", true));
        assert!(!alias.synced_at.is_empty());

        let request = server.requests.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((request.method.as_str(), request.path.as_str()), ("POST", "/api/alias/random/new"));
        assert_eq!(request.header("authentication"), Some("test-key-123"));
        assert_eq!(serde_json::from_str::<Value>(&request.body).unwrap(), json!({ "note": "For the dentist" }));

        // It is in the aliases table, with its mailbox, like an alias that came from a sync.
        let conn = state.conn.lock().unwrap();
        let stored = simplelogin::stored_alias(&conn, 4242).unwrap();
        assert_eq!(stored.email, "quiet_river123@sl.example");
        let mailbox: String = conn
            .query_row("SELECT email FROM alias_mailboxes WHERE sl_alias_id = 4242", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mailbox, "me@example.org");
    }

    #[tokio::test]
    async fn a_refused_request_stores_nothing_and_reports_the_status() {
        let server = fake_http(400, r#"{"error": "You have reached the limit of a free account"}"#);
        let state = state();
        save_sl(&state, &server.base_url, "test-key-123");
        let error = create_alias_for(&state, &local_client(), None).await.unwrap_err();
        assert_eq!(error, "SL_400: You have reached the limit of a free account");
        assert_eq!(alias_count(&state), 0);
    }

    #[tokio::test]
    async fn a_new_alias_is_offered_as_a_suggestion_straight_away() {
        let server = fake_http(201, CREATED);
        let state = state();
        save_sl(&state, &server.base_url, "test-key-123");
        create_alias_for(&state, &local_client(), None).await.unwrap();
        let conn = state.conn.lock().unwrap();
        let list = crate::db::alias_suggestions(&conn, "mom@example.org").unwrap();
        assert_eq!((list[0].sl_alias_id, list[0].reason.as_str()), (4242, "default"));
    }

    #[test]
    fn receiving_uses_only_the_selected_login() {
        let state = state();
        let conn = state.conn.lock().unwrap();
        conn.execute("INSERT INTO accounts (email,smtp_host,smtp_port,smtp_tls,imap_login,imap_enabled)
            VALUES ('me@example.org','smtp.example.org',465,'ssl','own',1)", []).unwrap();
        crate::db::put_secret(&conn, &state.secret_box, "account_1_smtp_password", "sending").unwrap();
        assert!(imap_login(&conn, &state.secret_box, 1).is_err());
        crate::db::put_secret(&conn, &state.secret_box, "account_1_imap_password", "receiving").unwrap();
        assert_eq!(imap_login(&conn, &state.secret_box, 1).unwrap().password, "receiving");
        conn.execute("UPDATE accounts SET imap_login='same'", []).unwrap();
        assert_eq!(imap_login(&conn, &state.secret_box, 1).unwrap().password, "sending");
    }
}
