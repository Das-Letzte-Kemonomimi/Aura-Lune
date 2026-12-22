//! System font enumeration façade (fontconfig on Linux, DirectWrite on Windows).

use crate::commands::error::CommandError;
use std::collections::BTreeMap;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Family names from newline-separated font output: trimmed, without hidden (dot-prefixed)
/// families, deduplicated ignoring case, and sorted ignoring case.
pub fn parse_font_families(output: &str) -> Vec<String> {
    let families: BTreeMap<String, &str> = output
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty() && !name.starts_with('.'))
        .map(|name| (name.to_lowercase(), name))
        .collect();
    families.into_values().map(str::to_owned).collect()
}

/// Lists the locally installed font families.
pub async fn list_system_fonts() -> Result<Vec<String>, CommandError> {
    imp::list_system_fonts().await
}
