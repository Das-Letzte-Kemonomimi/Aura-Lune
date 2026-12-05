//! Installed fonts, for the UI font setting.

use std::collections::BTreeMap;

use super::error::CommandError;

/// Family names from `fc-list --format "%{family[0]}\n"` output: trimmed, without hidden
/// (dot-prefixed) families, one per name ignoring case, sorted ignoring case.
pub fn parse_font_families(output: &str) -> Vec<String> {
    let families: BTreeMap<String, &str> = output
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty() && !name.starts_with('.'))
        .map(|name| (name.to_lowercase(), name))
        .collect();
    families.into_values().map(str::to_owned).collect()
}

/// Lists the locally installed font families. Fontconfig is the source WebKitGTK renders from.
#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<String>, CommandError> {
    let output = crate::setup::host_tokio_command("fc-list")
        .args(["--format", "%{family[0]}\n"])
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| CommandError::from(e).context("Failed to run fc-list"))?;
    if !output.status.success() {
        let status = output.status;
        return Err(CommandError::internal(format!("fc-list failed: {status}")));
    }
    Ok(parse_font_families(&String::from_utf8_lossy(
        &output.stdout,
    )))
}
