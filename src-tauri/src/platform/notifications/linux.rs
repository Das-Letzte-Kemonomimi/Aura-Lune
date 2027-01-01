//! Linux desktop notification backend via `notify-send`.

use crate::commands::error::CommandError;

/// Shows a native desktop notification (best-effort; callers check user preferences first).
pub async fn show_notification(
    title: String,
    body: String,
    icon: Option<String>,
) -> Result<(), CommandError> {
    tokio::task::spawn_blocking(move || {
        let desktop_entry = if crate::platform::env::is_flatpak() {
            crate::platform::env::FLATPAK_APP_ID
        } else {
            "auralune"
        };
        let mut cmd = crate::platform::env::host_command("notify-send");
        cmd.args(["-a", "Auralune", "-u", "normal", "-h"])
            .arg(format!("string:desktop-entry:{desktop_entry}"));
        if let Some(icon) = icon {
            cmd.arg("-i").arg(icon);
        }
        // `--` ends the options: a title starting with `-` is not read as a flag.
        cmd.arg("--").arg(&title).arg(&body);
        let _ = crate::platform::env::spawn_and_reap(&mut cmd);
    })
    .await?;
    Ok(())
}
