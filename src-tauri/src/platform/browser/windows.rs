//! Windows default browser detection via `HKCU\...\UrlAssociations\https\UserChoice\ProgId`.

use super::map_windows_progid_to_ytdlp_browser;
use crate::commands::error::CommandError;
use std::path::PathBuf;
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE, RegCloseKey, RegOpenKeyExW, RegQueryValueExW,
};
use windows::core::w;

fn read_https_prog_id() -> Option<String> {
    let mut hkey = HKEY::default();
    let subkey =
        w!("Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice");
    // SAFETY: Read-only registry lookup for the current user's default HTTPS handler.
    let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey, Some(0), KEY_READ, &mut hkey) };
    if status != windows::Win32::Foundation::ERROR_SUCCESS {
        return None;
    }

    let mut buf = vec![0u16; 256];
    let mut byte_len = (buf.len() * std::mem::size_of::<u16>()) as u32;
    let mut kind = REG_VALUE_TYPE::default();
    let query_status = unsafe {
        RegQueryValueExW(
            hkey,
            w!("ProgId"),
            None,
            Some(&mut kind),
            Some(buf.as_mut_ptr().cast()),
            Some(&mut byte_len),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }

    if query_status != windows::Win32::Foundation::ERROR_SUCCESS || byte_len == 0 {
        return None;
    }
    let u16_len = (byte_len as usize) / std::mem::size_of::<u16>();
    let slice = &buf[..u16_len.min(buf.len())];
    let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    let text = String::from_utf16_lossy(&slice[..end]).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub(super) fn detect_default_browser_target() -> Result<String, CommandError> {
    let appdata = std::env::var_os("APPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    if let Some(prog_id) = read_https_prog_id() {
        if let Some(target) = map_windows_progid_to_ytdlp_browser(&prog_id, appdata.as_deref()) {
            return Ok(target);
        }
        return Err(CommandError::validation(format!(
            "Default browser '{prog_id}' cannot be auto-imported. Sign in in your browser and paste your Cookie header under Advanced below."
        )));
    }
    Err(CommandError::validation(
        "Could not detect a supported default browser automatically. Sign in in your browser and paste your Cookie header under Advanced below.",
    ))
}
