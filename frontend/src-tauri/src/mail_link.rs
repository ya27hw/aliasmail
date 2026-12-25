// The reader never navigates the webview. Only a reviewed web URL can reach
// the system browser, as one argument, without a shell.
fn web_address(value: &str) -> Result<reqwest::Url, String> {
    let invalid = || "This address cannot be opened.".to_string();
    let url = reqwest::Url::parse(value).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || value.chars().any(char::is_control)
        || url.as_str() != value
    {
        return Err(invalid());
    }
    Ok(url)
}

#[tauri::command]
pub async fn open_mail_link(url: String) -> Result<(), String> {
    let address = web_address(&url)?;
    #[cfg(target_os = "macos")]
    let launcher = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let launcher = "explorer.exe";
    #[cfg(target_os = "linux")]
    let launcher = "xdg-open";

    #[cfg(desktop)]
    if std::process::Command::new(launcher)
        .arg(address.as_str())
        .status()
        .is_ok_and(|status| status.success())
    {
        return Ok(());
    }
    #[cfg(mobile)]
    let _ = address;
    Err("Could not open a browser. Copy the address above instead.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_canonical_web_addresses_can_reach_the_launcher() {
        for url in [
            "file:///tmp/x",
            "javascript:alert(1)",
            "data:,x",
            "tauri://localhost",
            "https://name@example.org/",
            "https://example.org/\n",
            "--help",
            "//example.org",
        ] {
            assert!(web_address(url).is_err());
        }
        assert!(web_address("https://example.org/read?id=3&lang=en#top").is_ok());
        assert!(web_address("http://example.net/").is_ok());
    }
}
