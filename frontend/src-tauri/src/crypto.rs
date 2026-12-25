use fernet::Fernet;
use sha2::{Digest, Sha256};
use base64::engine::general_purpose::URL_SAFE;
use base64::Engine;
use std::fs::{self, OpenOptions};
use std::io::{Error, ErrorKind, Write};
use std::path::{Path, PathBuf};

pub struct SecretBox {
    fernet: Fernet,
}

impl SecretBox {
    pub fn new(master_key: &str) -> Self {
        let digest = Sha256::digest(master_key.as_bytes());
        let b64_key = URL_SAFE.encode(digest);
        let fernet = Fernet::new(&b64_key).expect("valid 32-byte b64 key");
        Self { fernet }
    }

    pub fn seal(&self, plaintext: &str) -> String {
        self.fernet.encrypt(plaintext.as_bytes())
    }

    pub fn unseal(&self, token: &str) -> Result<String, String> {
        self.fernet
            .decrypt(token)
            .map(|bytes| String::from_utf8_lossy(&bytes).to_string())
            .map_err(|e| format!("cannot decrypt: {:?}", e))
    }
}

/// The key that seals saved secrets. An explicit SCM_MASTER_KEY wins. Otherwise a random key is
/// created once in `dir`, in an owner-only file, and reused on every later start. No key is built
/// into the app, so a copy of the source or the binary does not reveal the secrets.
pub fn load_or_create_master_key(dir: &Path, env_override: Option<String>) -> std::io::Result<String> {
    if let Some(key) = env_override.filter(|value| !value.trim().is_empty()) {
        return Ok(key);
    }
    let path: PathBuf = dir.join("master.key");
    match fs::read_to_string(&path) {
        Ok(stored) if stored.trim().is_empty() => {
            return Err(Error::new(ErrorKind::InvalidData, "The saved key is empty. Restore it from a backup."));
        }
        Ok(stored) => return Ok(stored.trim().to_string()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    fs::create_dir_all(dir)?;
    let key = Fernet::generate_key();
    let mut options = OpenOptions::new();
    // A concurrent launch must never replace a key the other process just created.
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&path)?.write_all(key.as_bytes())?;
    Ok(key)
}

/// Makes a file readable and writable by its owner only. Other platforms have no such mode, so they skip it.
pub fn restrict_to_owner(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("scm-crypto-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn test_seal_and_unseal() {
        let sb = SecretBox::new("test-master-key-xyz");
        let token = sb.seal("hello simplelogin");
        let decrypted = sb.unseal(&token).expect("should decrypt");
        assert_eq!(decrypted, "hello simplelogin");
    }

    #[test]
    fn explicit_key_wins_and_nothing_is_written() {
        let dir = scratch_dir("explicit");
        let key = load_or_create_master_key(&dir, Some("from-env".to_string())).unwrap();
        assert_eq!(key, "from-env");
        assert!(!dir.join("master.key").exists());
    }

    #[test]
    fn blank_override_is_ignored() {
        let dir = scratch_dir("blank");
        let key = load_or_create_master_key(&dir, Some("   ".to_string())).unwrap();
        assert!(!key.trim().is_empty());
        assert!(dir.join("master.key").exists());
    }

    #[test]
    fn generated_key_is_created_once_and_reused() {
        let dir = scratch_dir("reuse");
        let first = load_or_create_master_key(&dir, None).unwrap();
        let second = load_or_create_master_key(&dir, None).unwrap();
        assert_eq!(first, second);
        assert!(first.len() >= 40);
    }

    #[cfg(unix)]
    #[test]
    fn restrict_to_owner_sets_mode_600() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("restrict");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("app.db");
        fs::write(&file, b"placeholder").unwrap();
        restrict_to_owner(&file).unwrap();
        let mode = fs::metadata(&file).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn generated_key_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("mode");
        load_or_create_master_key(&dir, None).unwrap();
        let mode = fs::metadata(dir.join("master.key")).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[test]
    fn damaged_key_is_never_overwritten() {
        let dir = scratch_dir("damaged");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("master.key");
        fs::write(&file, b"").unwrap();
        assert!(load_or_create_master_key(&dir, None).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"");
    }
}
