//! Linux hicolor icon theme and `.desktop` entry installation.

use std::path::Path;

pub(crate) fn write_file_if_changed(path: &Path, expected: &[u8]) -> std::io::Result<bool> {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() == expected.len() as u64 {
            if let Ok(existing) = std::fs::read(path) {
                if existing == expected {
                    return Ok(false);
                }
            }
        }
    }
    std::fs::write(path, expected)?;
    Ok(true)
}

pub(super) fn sync_os_desktop_identity(icon_bytes: &[u8]) {
    // The Flatpak ships its own icon and desktop entry, and cannot write the host's.
    if crate::setup::is_flatpak() {
        return;
    }

    if let Some(home) = std::env::var_os("HOME") {
        let base_icons = std::path::PathBuf::from(home.clone()).join(".local/share/icons/hicolor");
        let sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
        let mut icons_changed = false;
        for s in sizes {
            let dir = base_icons.join(format!("{s}x{s}/apps"));
            let _ = std::fs::create_dir_all(&dir);

            if matches!(
                write_file_if_changed(&dir.join("auralune.png"), icon_bytes),
                Ok(true)
            ) {
                icons_changed = true;
            }
            if matches!(
                write_file_if_changed(&dir.join("auralune-desktop.png"), icon_bytes),
                Ok(true)
            ) {
                icons_changed = true;
            }
        }

        let apps_dir = std::path::PathBuf::from(home).join(".local/share/applications");
        let _ = std::fs::create_dir_all(&apps_dir);
        let desktop_content = r#"[Desktop Entry]
Name=Auralune
GenericName=Music Player
GenericName[pl]=Odtwarzacz muzyki
Comment=Poweramp & foobar2000 inspired Linux music player with anime aesthetics and real-time DSP
Comment[pl]=Inspirowany Powerampem i foobar2000 odtwarzacz muzyki dla Linuksa z estetyką anime i silnikiem DSP
Exec=auralune %U
Icon=auralune
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
MimeType=audio/flac;audio/mpeg;audio/ogg;audio/opus;audio/x-wav;audio/aac;audio/m4a;audio/x-m4a;
StartupNotify=true
StartupWMClass=auralune
Keywords=audio;music;player;dsp;soundtouch;rubberband;mpris;pipewire;
"#;
        let desktop_bytes = desktop_content.as_bytes();
        let _ = write_file_if_changed(&apps_dir.join("auralune.desktop"), desktop_bytes);
        let _ = write_file_if_changed(&apps_dir.join("auralune-desktop.desktop"), desktop_bytes);

        if icons_changed {
            let _ = crate::platform::env::host_command("gtk-update-icon-cache")
                .arg("-f")
                .arg("-t")
                .arg(base_icons)
                .output();
        }
    }
}

#[cfg(test)]
#[path = "linux_test.rs"]
mod tests;
