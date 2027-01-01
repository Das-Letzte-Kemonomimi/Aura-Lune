//! Linux Secret Service backend (`dbus-secret-service`).

use super::{KEYRING_APP_ID, SecretStore};
use std::collections::HashMap;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

/// What an entry of this app is found by.
fn attributes(key: &str) -> HashMap<&str, &str> {
    HashMap::from([("application", KEYRING_APP_ID), ("secret_key", key)])
}

/// D-Bus Secret Service implementation of [`SecretStore`].
struct LinuxSecretService;

/// Returns the platform's default [`SecretStore`].
pub fn default_secret_store() -> &'static dyn SecretStore {
    &LinuxSecretService
}

fn connect_secret_service() -> Option<dbus_secret_service::SecretService> {
    use dbus_secret_service::{EncryptionType, SecretService};
    std::env::var_os("DBUS_SESSION_BUS_ADDRESS")?;
    SecretService::connect(EncryptionType::Dh)
        .or_else(|_| SecretService::connect(EncryptionType::Plain))
        .ok()
}

fn read_secret(ss: &dbus_secret_service::SecretService, key: &str) -> Option<String> {
    let found = ss.search_items(attributes(key)).ok()?;
    let item = found.unlocked.into_iter().chain(found.locked).next()?;
    let _ = item.ensure_unlocked();
    let bytes = item.get_secret().ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let trimmed = text.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

impl SecretStore for LinuxSecretService {
    fn get(&self, key: &str) -> Option<String> {
        read_secret(&connect_secret_service()?, key)
    }

    /// One connection for all keys: each one negotiates its own encryption.
    fn get_many(&self, keys: &[&str]) -> HashMap<String, String> {
        let Some(ss) = connect_secret_service() else {
            return HashMap::new();
        };
        keys.iter()
            .filter_map(|key| Some(((*key).to_string(), read_secret(&ss, key)?)))
            .collect()
    }

    fn set(&self, key: &str, value: &str) -> bool {
        let Some(ss) = connect_secret_service() else {
            return false;
        };
        let Ok(collection) = ss.get_default_collection() else {
            return false;
        };
        if collection.ensure_unlocked().is_err() {
            return false;
        }
        let label = format!("Auralune provider secret ({key})");
        collection
            .create_item(
                &label,
                attributes(key),
                value.as_bytes(),
                true,
                "text/plain",
            )
            .is_ok()
    }

    fn delete(&self, key: &str) -> bool {
        let Some(ss) = connect_secret_service() else {
            return true;
        };
        let Ok(found) = ss.search_items(attributes(key)) else {
            return false;
        };
        let mut gone = true;
        for item in found.unlocked.into_iter().chain(found.locked) {
            gone &= item.delete().is_ok();
        }
        gone
    }
}

/// Creates a brand-new private file (`0600`), never readable by others.
pub fn open_private_file_create_new(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}
