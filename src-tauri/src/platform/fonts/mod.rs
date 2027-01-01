//! System font enumeration façade (fontconfig on Linux, DirectWrite on Windows).

use std::collections::BTreeMap;

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::list_system_fonts;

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
