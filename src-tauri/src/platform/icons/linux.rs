//! Linux hicolor icon theme and `.desktop` entry installation.

use crate::updater::InstallKind;
use std::path::{Path, PathBuf};

/// The entry every version up to 3.0.1 wrote, whatever the installation. Entries written now differ
/// only in [`EXEC_LINE`], and [`remove_own_entry`] recognises both by the other lines.
const ENTRY: &str = r#"[Desktop Entry]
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
const EXEC_LINE: &str = "Exec=auralune %U";

/// Named after the window's app ID, which is how the desktop finds the icon of a running app.
const ENTRY_NAME: &str = "auralune.desktop";
/// A second copy that versions up to 3.0.1 wrote. It showed Auralune twice in the menu.
const OLD_ENTRY_NAME: &str = "auralune-desktop.desktop";

pub(crate) fn write_file_if_changed(path: &Path, expected: &[u8]) -> std::io::Result<bool> {
    if let Ok(meta) = std::fs::metadata(path)
        && meta.len() == expected.len() as u64
        && let Ok(existing) = std::fs::read(path)
        && existing == expected
    {
        return Ok(false);
    }
    std::fs::write(path, expected)?;
    Ok(true)
}

pub(super) fn sync_os_desktop_identity(icon_bytes: &[u8]) {
    // The Flatpak ships its own icon and desktop entry, and cannot write the host's.
    if crate::platform::env::is_flatpak() {
        return;
    }

    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let base_icons = home.join(".local/share/icons/hicolor");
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

        let appimage = std::env::var_os("APPIMAGE").map(PathBuf::from);
        let appdir = std::env::var_os("APPDIR").map(PathBuf::from);
        let exe = std::env::current_exe().unwrap_or_default();
        sync_menu_entry(
            &home,
            crate::platform::updater::detect_install_kind(),
            own_appimage(appimage.as_deref(), appdir.as_deref(), &exe),
            ["/usr/share/applications", "/usr/local/share/applications"]
                .iter()
                .any(|dir| Path::new(dir).join(ENTRY_NAME).is_file()),
        );

        if icons_changed {
            let _ = crate::platform::env::host_command("gtk-update-icon-cache")
                .arg("-f")
                .arg("-t")
                .arg(base_icons)
                .output();
        }
    }
}

/// `$APPIMAGE`, if it is this app's. A terminal or file manager that is itself an AppImage passes
/// its own on to everything it starts.
fn own_appimage<'a>(
    appimage: Option<&'a Path>,
    appdir: Option<&Path>,
    exe: &Path,
) -> Option<&'a Path> {
    let appdir = appdir?.canonicalize().ok()?;
    let exe = exe.canonicalize().ok()?;
    appimage.filter(|path| path.is_absolute() && exe.starts_with(appdir))
}

/// Keeps the user's menu entry pointing at something that exists.
///
/// - An AppImage gets an entry for the launcher from `install.sh`, or else for its own file.
/// - Packages ship an entry, which one in the home folder would hide (`packaged` says one is there),
///   and the portable archive has a script for it, so an entry left by the app is removed.
/// - Dev builds leave the menu to the installed app.
fn sync_menu_entry(home: &Path, kind: InstallKind, appimage: Option<&Path>, packaged: bool) {
    if matches!(kind, InstallKind::DevServer | InstallKind::Flatpak) {
        return;
    }
    let apps_dir = home.join(".local/share/applications");
    remove_own_entry(&apps_dir.join(OLD_ENTRY_NAME));

    let entry = apps_dir.join(ENTRY_NAME);
    let launcher = home.join(".local/bin/auralune");
    let has_launcher = launcher.is_file();
    let is_appimage = matches!(
        kind,
        InstallKind::AppImageManaged | InstallKind::AppImageOther
    );
    let exec = match appimage {
        _ if has_launcher && is_appimage => exec_lines(&launcher, false),
        // An installed copy next to this package or portable folder: its entry is not ours to change.
        _ if has_launcher => return,
        Some(appimage) if is_appimage && !packaged => exec_lines(appimage, true),
        _ => None,
    };
    let Some(exec) = exec else {
        remove_own_entry(&entry);
        return;
    };
    let _ = std::fs::create_dir_all(&apps_dir);
    if let Err(e) = write_file_if_changed(&entry, ENTRY.replace(EXEC_LINE, &exec).as_bytes()) {
        tracing::warn!("Could not write the menu entry {}: {e}", entry.display());
    }
}

/// The `Exec` line that starts `program`, escaped as the Desktop Entry Specification asks. With
/// `try_exec`, menus hide the entry once the file is gone. `None` for a path an entry cannot hold.
fn exec_lines(program: &Path, try_exec: bool) -> Option<String> {
    let program = program
        .to_str()
        .filter(|path| !path.contains(char::is_control))?;
    let mut quoted = String::new();
    for c in program.chars() {
        match c {
            '"' | '`' | '$' | '\\' => quoted.extend(['\\', c]),
            '%' => quoted.push_str("%%"),
            _ => quoted.push(c),
        }
    }
    // Every value of an entry escapes its backslashes, on top of the quoting inside `Exec`.
    let escape = |value: &str| value.replace('\\', r"\\");
    let mut lines = format!("Exec=\"{}\" %U", escape(&quoted));
    if try_exec {
        lines.push_str(&format!("\nTryExec={}", escape(program)));
    }
    Some(lines)
}

/// Removes an entry this app or `install.sh` wrote. One that the user made or edited stays.
fn remove_own_entry(path: &Path) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return;
    };
    let other_lines = |text: &str| -> Vec<String> {
        text.lines()
            .filter(|line| !line.starts_with("Exec=") && !line.starts_with("TryExec="))
            .map(str::to_owned)
            .collect()
    };
    if other_lines(&content) == other_lines(ENTRY)
        && let Err(e) = std::fs::remove_file(path)
    {
        tracing::warn!("Could not remove the menu entry {}: {e}", path.display());
    }
}

#[cfg(test)]
#[path = "linux_test.rs"]
mod tests;
