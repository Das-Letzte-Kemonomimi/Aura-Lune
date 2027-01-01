//! Linux font enumeration via `fc-list`.

use super::parse_font_families;
use crate::commands::error::CommandError;

/// Lists the locally installed font families.
pub async fn list_system_fonts() -> Result<Vec<String>, CommandError> {
    let output = crate::platform::env::host_tokio_command("fc-list")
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
