//! Linux default browser detection via `xdg-settings` / `xdg-mime` / `$BROWSER`.

use super::map_desktop_entry_to_ytdlp_browser;
use crate::commands::error::CommandError;

fn query_xdg_default(cmd: &str, args: &[&str]) -> Option<String> {
    let output = crate::platform::env::host_command(cmd)
        .args(args)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!val.is_empty()).then_some(val)
}

pub(super) fn detect_default_browser_target() -> Result<String, CommandError> {
    let detected = query_xdg_default("xdg-settings", &["get", "default-web-browser"])
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "x-scheme-handler/https"]))
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "text/html"]));

    if let Some(desktop_id) = detected {
        if let Some(target) = map_desktop_entry_to_ytdlp_browser(&desktop_id) {
            return Ok(target);
        }
        return Err(CommandError::validation(format!(
            "Default browser '{desktop_id}' cannot be auto-imported. Sign in in your browser and paste your Cookie header under Advanced below."
        )));
    }

    if let Ok(browser_env) = std::env::var("BROWSER") {
        let first = browser_env.split(':').next().unwrap_or("");
        if let Some(target) = map_desktop_entry_to_ytdlp_browser(first) {
            return Ok(target);
        }
    }

    Err(CommandError::validation(
        "Could not detect a supported default browser automatically. Sign in in your browser and paste your Cookie header under Advanced below.",
    ))
}
