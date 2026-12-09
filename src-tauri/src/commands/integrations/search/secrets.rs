//! Secure credential storage for streaming & self-hosted music providers.
//!
//! Uses Linux Secret Service (`dbus-secret-service` over D-Bus) when available,
//! with transparent migration from legacy SQLite `app_settings` entries and a
//! `0600` private file fallback for headless environments without a keyring daemon.

use crate::commands::error::CommandError;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tracing::warn;

const KEYRING_ATTR_APP_KEY: &str = "application";
const KEYRING_ATTR_APP_VAL: &str = "com.auralune.player";
const KEYRING_ATTR_SECRET_KEY: &str = "secret_key";

static FALLBACK_SECRETS_LOCK: Mutex<()> = Mutex::new(());
static PRIVATE_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn private_secrets_file(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join(".secrets.json")
}

/// Atomically writes a private `0600` file via a freshly created `0600` sibling temp file so
/// there is never a world-readable permission window between creation and `chmod`.
pub fn write_private_file_0600(
    path: &Path,
    bytes: &[u8],
    context: &str,
) -> Result<(), CommandError> {
    let parent = path.parent().ok_or_else(|| {
        CommandError::validation(format!(
            "Private file path has no parent: {}",
            path.display()
        ))
    })?;
    std::fs::create_dir_all(parent)
        .map_err(|e| CommandError::from(e).context("Failed to create provider data dir"))?;
    let seq = PRIVATE_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".tmp.{}.{seq}", std::process::id()));

    let write_res = (|| -> std::io::Result<()> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&tmp_path, path)?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(CommandError::from(err).context(context));
    }
    Ok(())
}

fn read_fallback_map(path: &Path) -> HashMap<String, String> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

fn write_fallback_map(path: &Path, map: &HashMap<String, String>) -> Result<(), CommandError> {
    if map.is_empty() {
        if let Err(e) = std::fs::remove_file(path) {
            if e.kind() != std::io::ErrorKind::NotFound {
                return Err(CommandError::from(e).context("Failed to remove empty secrets file"));
            }
        }
        return Ok(());
    }
    let json = serde_json::to_string_pretty(map)
        .map_err(|e| CommandError::internal(format!("Failed to serialize secrets: {e}")))?;
    write_private_file_0600(
        path,
        json.as_bytes(),
        "Failed to write private provider secrets",
    )
}

#[cfg(target_os = "linux")]
fn connect_secret_service() -> Option<dbus_secret_service::SecretService> {
    use dbus_secret_service::{EncryptionType, SecretService};
    std::env::var_os("DBUS_SESSION_BUS_ADDRESS")?;
    SecretService::connect(EncryptionType::Dh)
        .or_else(|_| SecretService::connect(EncryptionType::Plain))
        .ok()
}

#[cfg(target_os = "linux")]
fn keyring_get(key: &str) -> Option<String> {
    let ss = connect_secret_service()?;
    let attrs = HashMap::from([
        (KEYRING_ATTR_APP_KEY, KEYRING_ATTR_APP_VAL),
        (KEYRING_ATTR_SECRET_KEY, key),
    ]);
    let found = ss.search_items(attrs).ok()?;
    let item = found.unlocked.into_iter().chain(found.locked).next()?;
    let _ = item.ensure_unlocked();
    let bytes = item.get_secret().ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

#[cfg(not(target_os = "linux"))]
fn keyring_get(_key: &str) -> Option<String> {
    None
}

#[cfg(target_os = "linux")]
fn keyring_set(key: &str, value: &str) -> bool {
    let Some(ss) = connect_secret_service() else {
        return false;
    };
    let Ok(collection) = ss.get_default_collection() else {
        return false;
    };
    if collection.ensure_unlocked().is_err() {
        return false;
    }
    let attrs = HashMap::from([
        (KEYRING_ATTR_APP_KEY, KEYRING_ATTR_APP_VAL),
        (KEYRING_ATTR_SECRET_KEY, key),
    ]);
    let label = format!("Auralune provider secret ({key})");
    collection
        .create_item(&label, attrs, value.as_bytes(), true, "text/plain")
        .is_ok()
}

#[cfg(not(target_os = "linux"))]
fn keyring_set(_key: &str, _value: &str) -> bool {
    false
}

#[cfg(target_os = "linux")]
fn keyring_delete(key: &str) {
    let Some(ss) = connect_secret_service() else {
        return;
    };
    let attrs = HashMap::from([
        (KEYRING_ATTR_APP_KEY, KEYRING_ATTR_APP_VAL),
        (KEYRING_ATTR_SECRET_KEY, key),
    ]);
    if let Ok(found) = ss.search_items(attrs) {
        for item in found.unlocked.into_iter().chain(found.locked) {
            let _ = item.delete();
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn keyring_delete(_key: &str) {}

/// Stores a provider secret in OS keyring when available, falling back to `0600` private storage.
pub async fn store_provider_secret(
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let dir = data_dir.to_path_buf();
    let k = key.to_string();
    let v = value.to_string();
    tokio::task::spawn_blocking(move || store_provider_secret_sync(&dir, &k, &v))
        .await
        .map_err(|e| CommandError::internal(format!("Secret storage task failed: {e}")))?
}

pub fn store_provider_secret_sync(
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let fallback_path = private_secrets_file(data_dir);
    let stored_in_keyring = keyring_set(key, value);
    let _guard = FALLBACK_SECRETS_LOCK
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    let mut map = read_fallback_map(&fallback_path);
    if stored_in_keyring {
        if map.remove(key).is_some() {
            let _ = write_fallback_map(&fallback_path, &map);
        }
        return Ok(());
    }
    map.insert(key.to_string(), value.to_string());
    write_fallback_map(&fallback_path, &map)
}

/// Removes a provider secret from OS keyring and private fallback storage.
pub async fn delete_provider_secret(data_dir: &Path, key: &str) -> Result<(), CommandError> {
    let dir = data_dir.to_path_buf();
    let k = key.to_string();
    tokio::task::spawn_blocking(move || delete_provider_secret_sync(&dir, &k))
        .await
        .map_err(|e| CommandError::internal(format!("Secret delete task failed: {e}")))?
}

pub fn delete_provider_secret_sync(data_dir: &Path, key: &str) -> Result<(), CommandError> {
    keyring_delete(key);
    let fallback_path = private_secrets_file(data_dir);
    let _guard = FALLBACK_SECRETS_LOCK
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    let mut map = read_fallback_map(&fallback_path);
    if map.remove(key).is_some() {
        write_fallback_map(&fallback_path, &map)?;
    }
    Ok(())
}

/// Loads provider secrets into `settings` from keyring / private fallback and migrates any legacy
/// plaintext SQLite `app_settings` secrets out of SQLite.
pub async fn hydrate_and_migrate_provider_secrets(
    db: &storage::Database,
    data_dir: &Path,
    settings: &mut HashMap<String, String>,
    secret_keys: &[&str],
) {
    let keys_owned: Vec<String> = secret_keys.iter().map(|s| (*s).to_string()).collect();
    let legacy_values: HashMap<String, String> = keys_owned
        .iter()
        .filter_map(|k| {
            settings
                .get(k)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .map(|v| (k.clone(), v))
        })
        .collect();

    let dir = data_dir.to_path_buf();
    let resolved_res = tokio::task::spawn_blocking(move || {
        let mut out = HashMap::new();
        let fallback_map = {
            let _guard = FALLBACK_SECRETS_LOCK
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            read_fallback_map(&private_secrets_file(&dir))
        };
        let mut scrub_keys = Vec::new();
        for key in keys_owned {
            if let Some(secret) = keyring_get(&key).or_else(|| fallback_map.get(&key).cloned()) {
                out.insert(key.clone(), secret);
                if legacy_values.contains_key(&key) {
                    scrub_keys.push(key);
                }
                continue;
            }
            if let Some(legacy) = legacy_values.get(&key) {
                if store_provider_secret_sync(&dir, &key, legacy).is_ok() {
                    scrub_keys.push(key.clone());
                } else {
                    warn!("Could not migrate provider secret '{key}' to keyring/private storage; keeping legacy SQLite value");
                }
                out.insert(key, legacy.clone());
            }
        }
        (out, scrub_keys)
    })
    .await;

    let Ok((resolved, scrub_keys)) = resolved_res else {
        return;
    };
    for (k, v) in resolved {
        settings.insert(k, v);
    }
    for key in scrub_keys {
        if let Err(e) = db.set_app_setting(&key, "").await {
            warn!("Failed to scrub migrated provider secret '{key}' from app_settings: {e}");
        }
    }
}
