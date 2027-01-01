//! Windows Credential Manager backend (`CredReadW` / `CredWriteW` / `CredDeleteW`).

use super::{KEYRING_APP_ID, SecretStore};
use std::path::Path;
use windows::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW,
    CredWriteW,
};
use windows::core::{PCWSTR, PWSTR};

/// Windows Credential Manager implementation of [`SecretStore`].
struct WindowsCredentialManager;

/// Returns the platform's default [`SecretStore`].
pub fn default_secret_store() -> &'static dyn SecretStore {
    &WindowsCredentialManager
}

fn target_name_wide(key: &str) -> Vec<u16> {
    format!("{KEYRING_APP_ID}:{key}")
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect()
}

impl SecretStore for WindowsCredentialManager {
    fn get(&self, key: &str) -> Option<String> {
        let target = target_name_wide(key);
        let mut cred_ptr: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `target` is NUL-terminated UTF-16; `cred_ptr` is freed via `CredFree` on success.
        let ok = unsafe {
            CredReadW(
                PCWSTR(target.as_ptr()),
                CRED_TYPE_GENERIC,
                None,
                &mut cred_ptr,
            )
        };
        if ok.is_err() || cred_ptr.is_null() {
            return None;
        }
        // SAFETY: `cred_ptr` is a valid credential returned by `CredReadW`.
        let result = unsafe {
            let cred = &*cred_ptr;
            if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
                None
            } else {
                let bytes = std::slice::from_raw_parts(
                    cred.CredentialBlob,
                    cred.CredentialBlobSize as usize,
                );
                String::from_utf8(bytes.to_vec())
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            }
        };
        // SAFETY: Releases memory allocated by `CredReadW`.
        unsafe { CredFree(cred_ptr.cast()) };
        result
    }

    fn set(&self, key: &str, value: &str) -> bool {
        let mut target = target_name_wide(key);
        let mut blob = value.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: All pointers in `cred` remain valid for the duration of `CredWriteW`.
        unsafe { CredWriteW(&cred, 0) }.is_ok()
    }

    fn delete(&self, key: &str) -> bool {
        let target = target_name_wide(key);
        // SAFETY: `target` is NUL-terminated UTF-16.
        let deleted = unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) };
        // Deleting one that does not exist is an error too.
        deleted.is_ok() || self.get(key).is_none()
    }
}

/// Creates a brand-new private file.
pub fn open_private_file_create_new(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}
