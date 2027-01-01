//! Linux default browser detection via `xdg-settings` / `xdg-mime` / `$BROWSER`.

use super::map_desktop_entry_to_ytdlp_browser_with_home;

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

/// The desktop entry of the default browser, or else a known one in `$BROWSER`.
pub(super) fn default_browser() -> Option<String> {
    query_xdg_default("xdg-settings", &["get", "default-web-browser"])
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "x-scheme-handler/https"]))
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "text/html"]))
        .or_else(|| {
            let browsers = std::env::var("BROWSER").ok()?;
            let first = browsers.split(':').next()?;
            ytdlp_target(first).map(|_| first.to_string())
        })
}

pub(super) fn ytdlp_target(name: &str) -> Option<String> {
    let home = crate::platform::paths::home_dir();
    map_desktop_entry_to_ytdlp_browser_with_home(name, home.as_deref())
}
