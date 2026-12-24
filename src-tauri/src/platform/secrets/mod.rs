//! OS credential store trait (`SecretStore`) and private file creation helpers.

use std::collections::HashMap;
use std::path::Path;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Target prefix used for OS keyring entries.
pub const KEYRING_APP_ID: &str = "com.auralune.player";

/// Synchronous OS keyring interface (D-Bus Secret Service on Linux, Credential Manager on Windows).
pub trait SecretStore: Send + Sync {
    fn get(&self, key: &str) -> Option<String>;
    /// Reads several secrets; the ones that exist are in the result.
    fn get_many(&self, keys: &[&str]) -> HashMap<String, String> {
        keys.iter()
            .filter_map(|key| Some(((*key).to_string(), self.get(key)?)))
            .collect()
    }
    fn set(&self, key: &str, value: &str) -> bool;
    /// Returns `false` when the secret is still there, for example because it stayed locked.
    fn delete(&self, key: &str) -> bool;
}

/// No-op keyring backend used in tests and headless environments without an OS store.
#[derive(Debug, Default)]
pub struct NoopSecretStore;

impl SecretStore for NoopSecretStore {
    fn get(&self, _key: &str) -> Option<String> {
        None
    }

    fn set(&self, _key: &str, _value: &str) -> bool {
        false
    }

    fn delete(&self, _key: &str) -> bool {
        true
    }
}

/// Returns the platform's default [`SecretStore`].
pub fn default_secret_store() -> &'static dyn SecretStore {
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        imp::default_store()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        static NOOP: NoopSecretStore = NoopSecretStore;
        &NOOP
    }
}

/// Atomically creates a brand-new private file (`0600` on Unix) without a world-readable window.
pub fn open_private_file_create_new(path: &Path) -> std::io::Result<std::fs::File> {
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        imp::open_private_file_create_new(path)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(path)
    }
}
