use reqwest::header::{HeaderMap, HeaderValue};
use rusqlite::{params, Connection};
use serde_json::Value;

pub fn check_address(base: &str) -> Result<(), String> {
    let invalid = || "Enter a SimpleLogin HTTPS address without a login, query or fragment.".to_string();
    let url = reqwest::Url::parse(base).map_err(|_| invalid())?;
    if url.scheme() != "https" || !url.has_host() || !url.username().is_empty()
        || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err(invalid());
    }
    Ok(())
}

// The custom Authentication header must never follow an HTTP redirect.
pub fn api_client(base: &str) -> Result<reqwest::Client, String> {
    check_address(base)?;
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

pub async fn test_api_key(base_url: &str, api_key: &str) -> Result<String, String> {
    let client = api_client(base_url)?;
    let url = format!("{}/api/user_info", base_url.trim_end_matches('/'));
    let mut headers = HeaderMap::new();
    headers.insert("Authentication", HeaderValue::from_str(api_key).map_err(|e| e.to_string())?);

    let resp = client
        .get(&url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| format!("Failed to reach SimpleLogin: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("SimpleLogin error (status {})", resp.status()));
    }

    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let name = json.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let email = json.get("email").and_then(|v| v.as_str()).unwrap_or("");
    Ok(format!("Connected to SimpleLogin as {} <{}>", name, email))
}

pub async fn fetch_all_aliases(base_url: &str, api_key: &str) -> Result<Vec<Value>, String> {
    let client = api_client(base_url)?;
    let mut headers = HeaderMap::new();
    headers.insert("Authentication", HeaderValue::from_str(api_key).map_err(|e| e.to_string())?);

    let mut all_aliases = Vec::new();

    for page in 0..100 {
        let url = format!("{}/api/v2/aliases?page_id={}", base_url.trim_end_matches('/'), page);
        let resp = client
            .get(&url)
            .headers(headers.clone())
            .send()
            .await
            .map_err(|e| format!("Failed to fetch aliases: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("SimpleLogin alias sync failed with status {}", resp.status()));
        }

        let json: Value = resp.json().await.map_err(|e| e.to_string())?;
        match json.get("aliases").and_then(|v| v.as_array()) {
            Some(arr) if !arr.is_empty() => {
                all_aliases.extend(arr.clone());
            }
            Some(_) => break,
            None => return Err("SimpleLogin returned an unexpected alias list. Try syncing again.".into()),
        }
    }

    Ok(all_aliases)
}

pub fn save_aliases(conn: &mut Connection, aliases: &[Value]) -> Result<(usize, usize), String> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut total_synced = 0;
    let mut disabled_count = 0;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for alias in aliases {
        let id = alias.get("id").and_then(Value::as_i64).filter(|id| *id > 0).ok_or("Missing alias ID")?;
        let email = alias.get("email").and_then(Value::as_str).filter(|v| v.contains('@')).ok_or("Missing alias address")?;
        let enabled = alias.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
        if !enabled {
            disabled_count += 1;
        }

        tx.execute(
            "INSERT INTO aliases (sl_alias_id, email, enabled, synced_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(sl_alias_id) DO UPDATE SET email = excluded.email, enabled = excluded.enabled, synced_at = excluded.synced_at",
            params![id, email, if enabled { 1 } else { 0 }, &now],
        )
        .map_err(|e| e.to_string())?;

        tx.execute("DELETE FROM alias_mailboxes WHERE sl_alias_id = ?", params![id])
            .map_err(|e| e.to_string())?;

        if let Some(mb) = alias.get("mailbox").and_then(|m| m.get("email")).and_then(|e| e.as_str()) {
            let _ = tx.execute("INSERT OR IGNORE INTO alias_mailboxes (sl_alias_id, email) VALUES (?, ?)", params![id, mb]);
        }
        if let Some(mailboxes) = alias.get("mailboxes").and_then(|m| m.as_array()) {
            for m in mailboxes {
                if let Some(mb) = m.get("email").and_then(|e| e.as_str()) {
                    let _ = tx.execute("INSERT OR IGNORE INTO alias_mailboxes (sl_alias_id, email) VALUES (?, ?)", params![id, mb]);
                }
            }
        }
        total_synced += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;

    Ok((total_synced, disabled_count))
}

pub async fn ensure_contact(
    base_url: &str,
    api_key: &str,
    alias_id: i64,
    contact_email: &str,
    display_name: &str,
) -> Result<(i64, String, bool), String> {
    let client = api_client(base_url)?;
    let url = format!("{}/api/aliases/{}/contacts", base_url.trim_end_matches('/'), alias_id);
    let mut headers = HeaderMap::new();
    headers.insert("Authentication", HeaderValue::from_str(api_key).map_err(|e| e.to_string())?);

    let contact_str = if display_name.is_empty() {
        contact_email.to_string()
    } else {
        format!("{} <{}>", display_name, contact_email)
    };

    let body = serde_json::json!({ "contact": contact_str });

    let resp = client
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("SimpleLogin contact create error: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let detail = resp.text().await.unwrap_or_default();
        return Err(format!("SL_{}: {}", status, detail));
    }

    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let id = json.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    let reverse_alias = json
        .get("reverse_alias_address")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing reverse_alias_address in SimpleLogin response".to_string())?;
    let existed = json.get("existed").and_then(|v| v.as_bool()).unwrap_or(false);

    Ok((id, reverse_alias.to_string(), existed))
}

// --- Creating a random alias ---
//
// SimpleLogin's public API (docs/api.md in the simple-login/app repository) creates a random alias with
// `POST /api/alias/random/new`. The API key goes in the `Authentication` header, as for every other call. The JSON body
// may carry a `note`. It answers 201 with the new alias in the same shape as `GET /api/aliases/:id` (`id`, `email`,
// `enabled`, `mailboxes`, ...) and also an `alias` key that holds the address. Errors are 4xx with `{"error": "..."}`.

/// The longest note that is sent with a new alias.
pub const NOTE_MAX_CHARS: usize = 1000;

/// The address and the JSON body of the request that creates a random alias. A note is trimmed, and a note that is empty
/// is left out. The body is `{}` when there is none, because the endpoint reads the body as JSON.
pub fn random_alias_request(base_url: &str, note: Option<&str>) -> Result<(String, Value), String> {
    let note = note.map(str::trim).filter(|note| !note.is_empty());
    if note.is_some_and(|note| note.chars().count() > NOTE_MAX_CHARS) {
        return Err(format!("The note is too long. The limit is {NOTE_MAX_CHARS} characters."));
    }
    let url = format!("{}/api/alias/random/new", base_url.trim_end_matches('/'));
    let body = match note {
        Some(note) => serde_json::json!({ "note": note }),
        None => serde_json::json!({}),
    };
    Ok((url, body))
}

/// The error text for a failed SimpleLogin call, in the form `SL_<status>: message` that the app already uses. SimpleLogin
/// answers `{"error": "..."}`. Anything else, such as a page from a proxy, is shown as the text it is. The message is kept
/// to one line of at most 200 characters, because the app reads this form with a pattern that stops at a line break.
pub fn sl_error(status: u16, body: &str) -> String {
    let from_json = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|json| json.get("error").and_then(Value::as_str).map(str::to_string));
    let text = from_json.unwrap_or_else(|| body.to_string());
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = one_line.chars().take(200).collect();
    if short.is_empty() {
        format!("SL_{status}: SimpleLogin gave no details.")
    } else {
        format!("SL_{status}: {short}")
    }
}

/// Reads SimpleLogin's answer to the request above. On success this is the alias as `{id, email, enabled, ...}` in the
/// shape that `save_aliases` takes. An answer without a real id (above zero) or without an address is an error, because
/// an alias stored under id 0 would be wrong for good.
pub fn parse_random_alias_response(status: u16, body: &str) -> Result<Value, String> {
    if !(200..300).contains(&status) {
        return Err(sl_error(status, body));
    }
    let json: Value = serde_json::from_str(body)
        .map_err(|_| format!("SL_{status}: SimpleLogin sent an answer that could not be read."))?;
    let id = json
        .get("id")
        .and_then(Value::as_i64)
        .filter(|id| *id > 0)
        .ok_or_else(|| format!("SL_{status}: SimpleLogin did not say which alias it created."))?;
    // The address is in `email`, and the random alias endpoint also repeats it in `alias`.
    let email = ["email", "alias"]
        .iter()
        .filter_map(|key| json.get(key).and_then(Value::as_str))
        .map(str::trim)
        .find(|email| email.contains('@'))
        .ok_or_else(|| format!("SL_{status}: SimpleLogin did not return the new address."))?;

    let mut alias = serde_json::Map::new();
    alias.insert("id".to_string(), Value::from(id));
    alias.insert("email".to_string(), Value::from(email));
    alias.insert("enabled".to_string(), Value::from(json.get("enabled").and_then(Value::as_bool).unwrap_or(true)));
    for key in ["mailbox", "mailboxes"] {
        if let Some(value) = json.get(key) {
            alias.insert(key.to_string(), value.clone());
        }
    }
    Ok(Value::Object(alias))
}

/// Asks SimpleLogin to create a random alias. This is the only part that uses the network.
pub async fn create_random_alias(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    note: Option<&str>,
) -> Result<Value, String> {
    let (url, body) = random_alias_request(base_url, note)?;
    let mut headers = HeaderMap::new();
    headers.insert("Authentication", HeaderValue::from_str(api_key).map_err(|e| e.to_string())?);
    let resp = client
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Failed to reach SimpleLogin: {}", e))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    parse_random_alias_response(status, &text)
}

/// Reads one alias back from the database.
pub fn stored_alias(conn: &Connection, id: i64) -> Result<crate::db::Alias, String> {
    conn.query_row(
        "SELECT sl_alias_id, email, enabled, synced_at FROM aliases WHERE sl_alias_id = ?",
        params![id],
        |r| {
            Ok(crate::db::Alias {
                sl_alias_id: r.get(0)?,
                email: r.get(1)?,
                enabled: r.get::<_, i64>(2)? == 1,
                synced_at: r.get(3)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::fake_http;
    use serde_json::json;
    use std::time::Duration;

    // A client that ignores any proxy in the environment, so a request to 127.0.0.1 stays on this computer.
    fn local_client() -> reqwest::Client {
        reqwest::Client::builder().no_proxy().build().unwrap()
    }

    // What SimpleLogin answers when it creates an alias: the alias object, plus an "alias" key with the address.
    const CREATED: &str = r#"{
        "alias": "quiet_river123@sl.example",
        "id": 4242,
        "email": "quiet_river123@sl.example",
        "name": null,
        "enabled": true,
        "creation_timestamp": 1700000000,
        "note": "For the dentist",
        "mailbox": {"id": 1, "email": "me@example.org"},
        "mailboxes": [{"id": 1, "email": "me@example.org"}],
        "nb_block": 0, "nb_forward": 0, "nb_reply": 0
    }"#;

    #[test]
    fn the_request_goes_to_the_random_alias_path_with_the_note_in_the_body() {
        let (url, body) = random_alias_request("https://app.simplelogin.io/", Some("  For the dentist  ")).unwrap();
        assert_eq!(url, "https://app.simplelogin.io/api/alias/random/new");
        assert_eq!(body, json!({ "note": "For the dentist" }));
        let (url, _) = random_alias_request("http://127.0.0.1:9999", None).unwrap();
        assert_eq!(url, "http://127.0.0.1:9999/api/alias/random/new");
    }

    #[test]
    fn without_a_note_the_body_is_an_empty_object() {
        assert_eq!(random_alias_request("https://x.example", None).unwrap().1, json!({}));
        assert_eq!(random_alias_request("https://x.example", Some("   ")).unwrap().1, json!({}));
    }

    #[test]
    fn a_note_may_have_a_thousand_characters_and_no_more() {
        assert!(random_alias_request("https://x.example", Some(&"é".repeat(1000))).is_ok());
        let error = random_alias_request("https://x.example", Some(&"é".repeat(1001))).unwrap_err();
        assert!(error.contains("1000"), "got: {error}");
    }

    #[test]
    fn a_created_alias_is_read_into_the_shape_the_database_takes() {
        let alias = parse_random_alias_response(201, CREATED).unwrap();
        assert_eq!(alias["id"], json!(4242));
        assert_eq!(alias["email"], json!("quiet_river123@sl.example"));
        assert_eq!(alias["enabled"], json!(true));
        assert_eq!(alias["mailboxes"][0]["email"], json!("me@example.org"));
        assert_eq!(alias["mailbox"]["email"], json!("me@example.org"));
    }

    #[test]
    fn the_address_may_come_only_in_the_alias_key_and_the_alias_is_enabled_unless_told_otherwise() {
        let alias = parse_random_alias_response(201, r#"{"id": 7, "alias": "a@sl.example"}"#).unwrap();
        assert_eq!(alias["email"], json!("a@sl.example"));
        assert_eq!(alias["enabled"], json!(true));
        let off = parse_random_alias_response(200, r#"{"id": 7, "email": "a@sl.example", "enabled": false}"#).unwrap();
        assert_eq!(off["enabled"], json!(false));
    }

    #[test]
    fn an_answer_without_a_real_id_or_address_is_an_error_and_never_id_zero() {
        for body in [
            r#"{"email": "a@sl.example"}"#,
            r#"{"id": 0, "email": "a@sl.example"}"#,
            r#"{"id": -3, "email": "a@sl.example"}"#,
            r#"{"id": "12", "email": "a@sl.example"}"#,
            r#"{"id": 12}"#,
            r#"{"id": 12, "email": "not-an-address"}"#,
            r#"{"id": 12, "email": ""}"#,
            "not json at all",
            "",
        ] {
            let error = parse_random_alias_response(201, body).unwrap_err();
            assert!(error.starts_with("SL_201: "), "{body:?} gave: {error}");
        }
    }

    #[test]
    fn a_failed_call_is_reported_as_sl_status_and_message() {
        let limit = parse_random_alias_response(400, r#"{"error": "You have reached the limit of a free account"}"#).unwrap_err();
        assert_eq!(limit, "SL_400: You have reached the limit of a free account");
        let key = parse_random_alias_response(401, r#"{"error": "Wrong api key"}"#).unwrap_err();
        assert_eq!(key, "SL_401: Wrong api key");
        assert_eq!(parse_random_alias_response(500, "").unwrap_err(), "SL_500: SimpleLogin gave no details.");
    }

    #[test]
    fn an_error_that_is_not_json_is_one_short_line() {
        let page = "<html>\n  <body>\n    <h1>429 Too Many Requests</h1>\n  </body>\n</html>";
        let error = sl_error(429, page);
        assert_eq!(error, "SL_429: <html> <body> <h1>429 Too Many Requests</h1> </body> </html>");
        assert!(!error.contains('\n'));
        let long = sl_error(502, &"x".repeat(5000));
        assert_eq!(long.chars().count(), "SL_502: ".len() + 200);
        // The app reads this form with the pattern ^SL_(\d+):\s*(.*)$, so it must not break across lines.
        assert!(!sl_error(400, "{\"error\": \"two\\nlines\"}").contains('\n'));
    }

    #[tokio::test]
    async fn the_request_reaches_a_local_server_with_the_key_and_the_note_and_the_alias_comes_back() {
        let server = fake_http(201, CREATED);
        let alias = create_random_alias(&local_client(), &server.base_url, "test-key-123", Some("For the dentist"))
            .await
            .unwrap();
        assert_eq!(alias["id"], json!(4242));

        let request = server.requests.recv_timeout(Duration::from_secs(5)).expect("the server saw a request");
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/api/alias/random/new");
        assert_eq!(request.header("Authentication"), Some("test-key-123"));
        assert!(request.header("content-type").unwrap_or("").starts_with("application/json"));
        let sent: Value = serde_json::from_str(&request.body).unwrap();
        assert_eq!(sent, json!({ "note": "For the dentist" }));
    }

    #[tokio::test]
    async fn a_refusal_from_the_server_comes_back_in_the_sl_form() {
        let server = fake_http(401, r#"{"error": "Wrong api key"}"#);
        let error = create_random_alias(&local_client(), &server.base_url, "wrong-key", None).await.unwrap_err();
        assert_eq!(error, "SL_401: Wrong api key");
        let request = server.requests.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&request.body).unwrap(), json!({}));
    }

    #[tokio::test]
    async fn a_server_that_cannot_be_reached_is_an_error() {
        // Bind a port and let it go, so nothing listens there.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let error = create_random_alias(&local_client(), &format!("http://127.0.0.1:{port}"), "k", None).await.unwrap_err();
        assert!(error.starts_with("Failed to reach SimpleLogin"), "got: {error}");
    }

    #[tokio::test]
    async fn a_key_that_cannot_be_a_header_is_refused_before_any_request() {
        let server = fake_http(201, CREATED);
        let error = create_random_alias(&local_client(), &server.base_url, "bad\nkey", None).await.unwrap_err();
        assert!(!error.is_empty());
        assert!(server.requests.recv_timeout(Duration::from_millis(300)).is_err(), "no request should have been made");
    }

    #[test]
    fn keys_only_go_to_secure_server_addresses() {
        assert!(check_address("https://example.org/sl/").is_ok());
        for bad in ["http://example.org", "https://user@example.org", "https://example.org?key=x",
                    "https://example.org/#x", "invalid"] {
            assert!(check_address(bad).is_err());
        }
    }
}
