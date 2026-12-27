//! Secure credential storage for streaming & self-hosted music providers.
//!
//! Uses the OS credential store via [`SecretStore`] (`dbus-secret-service` on Linux, Windows
//! Credential Manager on Windows), with transparent migration from legacy SQLite `app_settings`
//! entries and a private file fallback (`0600` on Unix) when the OS store is unavailable.

use crate::commands::error::CommandError;
use crate::fs_util::StagedFile;
use crate::platform::secrets::{SecretStore, default_secret_store, open_private_file_create_new};
use audio_engine::sync::LockExt;
use std::collections::{BTreeSet, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tracing::warn;

/// Held for the whole of a read, write or removal, so that moving a secret from the private file
/// into the keyring cannot undo a sign-in or a sign-out made meanwhile.
static SECRETS_LOCK: Mutex<()> = Mutex::new(());

/// Data folders whose keyring refused to take over a secret. Each further try could open another
/// password prompt, so the next one waits for the next start or a sign-in the keyring accepts.
static KEYRING_REFUSED: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

const KEYRING_KEPT_SIGN_IN: &str =
    "Your sign-ins could not be removed from the system keyring. Unlock it, then try again.";

pub fn private_secrets_file(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join(".secrets.json")
}

/// Atomically writes a private file (`0600` on Unix) via a freshly created sibling temp file so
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
    let write = || -> std::io::Result<()> {
        let staged = StagedFile::beside(path);
        let mut file = open_private_file_create_new(staged.path())?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        staged.persist(path)
    };
    write().map_err(|e| CommandError::from(e).context(context))
}

fn read_fallback_map(path: &Path) -> HashMap<String, String> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

fn write_fallback_map(path: &Path, map: &HashMap<String, String>) -> Result<(), CommandError> {
    if map.is_empty() {
        if let Err(e) = std::fs::remove_file(path)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            return Err(CommandError::from(e).context("Failed to remove empty secrets file"));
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

fn remove_from_fallback(path: &Path, key: &str) -> Result<(), CommandError> {
    let mut map = read_fallback_map(path);
    if map.remove(key).is_none() {
        return Ok(());
    }
    write_fallback_map(path, &map)
}

/// Stores a provider secret in OS keyring when available, falling back to private storage.
pub async fn store_provider_secret(
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let dir = data_dir.to_path_buf();
    let k = key.to_string();
    let v = value.to_string();
    tokio::task::spawn_blocking(move || store_provider_secret_sync(&dir, &k, &v)).await?
}

pub fn store_provider_secret_sync(
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    store_provider_secret_with_store(default_secret_store(), data_dir, key, value)
}

pub fn store_provider_secret_with_store(
    store: &dyn SecretStore,
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let _guard = SECRETS_LOCK.lock_safe();
    store_secret_locked(store, data_dir, key, value)
}

/// [`store_provider_secret_with_store`] for a caller that holds [`SECRETS_LOCK`].
fn store_secret_locked(
    store: &dyn SecretStore,
    data_dir: &Path,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let fallback_path = private_secrets_file(data_dir);
    if store.set(key, value) {
        KEYRING_REFUSED.lock_safe().remove(data_dir);
        // An entry left behind would win over the keyring at the next load.
        return remove_from_fallback(&fallback_path, key);
    }
    KEYRING_REFUSED.lock_safe().insert(data_dir.to_path_buf());
    let mut map = read_fallback_map(&fallback_path);
    map.insert(key.to_string(), value.to_string());
    write_fallback_map(&fallback_path, &map)
}

/// Removes a provider secret from OS keyring and private fallback storage. When the keyring keeps
/// it, nothing is removed and the sign-in stays as it was.
pub async fn delete_provider_secret(data_dir: &Path, key: &str) -> Result<(), CommandError> {
    let dir = data_dir.to_path_buf();
    let k = key.to_string();
    tokio::task::spawn_blocking(move || delete_provider_secret_sync(&dir, &k)).await?
}

pub fn delete_provider_secret_sync(data_dir: &Path, key: &str) -> Result<(), CommandError> {
    delete_provider_secret_with_store(default_secret_store(), data_dir, key)
}

pub fn delete_provider_secret_with_store(
    store: &dyn SecretStore,
    data_dir: &Path,
    key: &str,
) -> Result<(), CommandError> {
    let _guard = SECRETS_LOCK.lock_safe();
    if !store.delete(key) {
        return Err(CommandError::validation(KEYRING_KEPT_SIGN_IN));
    }
    remove_from_fallback(&private_secrets_file(data_dir), key)
}

/// Removes every sign-in of the providers from the OS credential store. A locked keyring answers
/// only once the listener has typed its password, so this fails after `patience`.
pub async fn forget_sign_ins(
    store: &'static dyn SecretStore,
    patience: Duration,
) -> Result<(), CommandError> {
    let forget = tokio::task::spawn_blocking(move || {
        super::PROVIDER_SECRET_KEYS
            .iter()
            .all(|key| store.delete(key))
    });
    let gone = match tokio::time::timeout(patience, forget).await {
        Ok(gone) => gone?,
        Err(_) => false,
    };
    if !gone {
        return Err(CommandError::validation(KEYRING_KEPT_SIGN_IN));
    }
    Ok(())
}

/// Removes sign-ins kept in files, and what was cached for the accounts.
pub fn forget_sign_in_files(data_dir: &Path) {
    let cache_dir = super::cache_meta::remote_audio_cache_dir(data_dir);
    let caches = ["youtube", "navidrome", "jellyfin"]
        .iter()
        .map(|id| providers::browse_cache::browse_cache_file(&cache_dir, id));
    let cookies = super::registry::youtube_cookies_file(data_dir);
    super::youtube_cookies::remove_leftover_copies(&cookies);
    let files = [private_secrets_file(data_dir), cookies];
    for file in files.into_iter().chain(caches) {
        if let Err(e) = std::fs::remove_file(&file)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            warn!("Could not remove {}: {e}", file.display());
        }
    }
}

/// Moves a secret from the private file into the keyring. It stays in the file when the keyring
/// refuses. The caller holds [`SECRETS_LOCK`].
fn move_to_keyring_locked(store: &dyn SecretStore, data_dir: &Path, key: &str, secret: &str) {
    if KEYRING_REFUSED.lock_safe().contains(data_dir) {
        return;
    }
    if !store.set(key, secret) {
        KEYRING_REFUSED.lock_safe().insert(data_dir.to_path_buf());
        return;
    }
    if let Err(e) = remove_from_fallback(&private_secrets_file(data_dir), key) {
        warn!("Could not remove provider secret '{key}' from the private file: {e}");
    }
}

/// Loads provider secrets into `settings` from keyring / private fallback and migrates any legacy
/// plaintext SQLite `app_settings` secrets out of SQLite.
pub async fn hydrate_and_migrate_provider_secrets(
    db: &storage::Database,
    data_dir: &Path,
    settings: &mut HashMap<String, String>,
    secret_keys: &[&str],
) {
    hydrate_and_migrate_provider_secrets_with_store(
        default_secret_store(),
        db,
        data_dir,
        settings,
        secret_keys,
    )
    .await;
}

/// Testable variant of [`hydrate_and_migrate_provider_secrets`] accepting an explicit [`SecretStore`].
pub async fn hydrate_and_migrate_provider_secrets_with_store(
    store: &'static dyn SecretStore,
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
        let _guard = SECRETS_LOCK.lock_safe();
        let fallback_path = private_secrets_file(&dir);
        let fallback_map = read_fallback_map(&fallback_path);
        let keys: Vec<&str> = keys_owned.iter().map(String::as_str).collect();
        let mut stored = store.get_many(&keys);
        let mut scrub_keys = Vec::new();
        for key in keys_owned {
            // A secret the keyring takes leaves the file, so one that is there is the newer one.
            let newer = fallback_map.get(&key).cloned();
            if let Some(ref secret) = newer {
                move_to_keyring_locked(store, &dir, &key, secret);
            }
            if let Some(secret) = newer.or_else(|| stored.remove(&key)) {
                out.insert(key.clone(), secret);
                if legacy_values.contains_key(&key) {
                    scrub_keys.push(key);
                }
                continue;
            }
            if let Some(legacy) = legacy_values.get(&key) {
                if store_secret_locked(store, &dir, &key, legacy).is_ok() {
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
