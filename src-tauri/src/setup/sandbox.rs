//! Flatpak detection. Inside the sandbox some of the app's usual jobs belong to Flatpak
//! (updates, the desktop entry and icons, GStreamer paths) or are out of reach (the host's
//! browser profiles). See `packaging/flatpak/README.md`.

/// Flatpak application ID, as in `packaging/flatpak/com.auralune.player.yml`.
pub const FLATPAK_APP_ID: &str = "com.auralune.player";

/// Whether the app runs inside a Flatpak sandbox: Flatpak puts `/.flatpak-info` into every one.
pub fn is_flatpak() -> bool {
    #[cfg(target_os = "linux")]
    {
        use std::path::Path;
        use std::sync::OnceLock;
        static FLATPAK: OnceLock<bool> = OnceLock::new();
        *FLATPAK.get_or_init(|| Path::new("/.flatpak-info").is_file())
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}
