//! Linux desktop notification backend via `notify-send`.

use crate::commands::error::CommandError;

pub(super) async fn show_notification(
    title: String,
    body: String,
    icon: Option<String>,
) -> Result<(), CommandError> {
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let mut cmd = crate::platform::env::host_command("notify-send");
        cmd.arg("-a").arg("Auralune");
        cmd.arg("-u").arg("normal");
        let desktop_entry = if crate::platform::env::is_flatpak() {
            crate::platform::env::FLATPAK_APP_ID
        } else {
            "auralune"
        };
        cmd.arg("-h")
            .arg(format!("string:desktop-entry:{desktop_entry}"));
        if let Some(ic) = icon {
            cmd.arg("-i").arg(ic);
        }
        // `--` ends the options: a title starting with `-` is not read as a flag.
        cmd.arg("--").arg(&title).arg(&body);
        // The child process is reaped in the background so no zombie processes are left.
        if let Ok(mut child) = cmd.spawn() {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
        Ok(())
    })
    .await?
}
