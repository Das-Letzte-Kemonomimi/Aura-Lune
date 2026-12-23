use super::{ENTRY, exec_lines, own_appimage, sync_menu_entry, write_file_if_changed};
use crate::updater::InstallKind;
use std::path::{Path, PathBuf};

fn temp_test_dir(name: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "auralune_themes_test_{name}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn test_write_file_if_changed_skips_identical_contents() {
    let dir = temp_test_dir("skip_unchanged");
    let path = dir.join("icon.png");

    // 1. Missing file is written.
    assert!(write_file_if_changed(&path, b"PNG_DATA_V1").unwrap());
    assert_eq!(std::fs::read(&path).unwrap(), b"PNG_DATA_V1");

    // 2. Identical content is skipped (returns false).
    assert!(!write_file_if_changed(&path, b"PNG_DATA_V1").unwrap());

    // 3. Same length but changed bytes overwrites and returns true.
    assert!(write_file_if_changed(&path, b"PNG_DATA_V2").unwrap());
    assert_eq!(std::fs::read(&path).unwrap(), b"PNG_DATA_V2");

    // 4. Different length overwrites and returns true.
    assert!(write_file_if_changed(&path, b"PNG_DATA_LONGER").unwrap());
    assert_eq!(std::fs::read(&path).unwrap(), b"PNG_DATA_LONGER");

    let _ = std::fs::remove_dir_all(&dir);
}

/// A home folder with the entries that every version up to 3.0.1 left there.
struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let home = Self(temp_test_dir(name));
        std::fs::create_dir_all(home.0.join(".local/share/applications")).unwrap();
        for entry in ["auralune.desktop", "auralune-desktop.desktop"] {
            std::fs::write(home.entry(entry), ENTRY).unwrap();
        }
        home
    }

    fn entry(&self, name: &str) -> PathBuf {
        self.0.join(".local/share/applications").join(name)
    }

    fn read(&self) -> Option<String> {
        std::fs::read_to_string(self.entry("auralune.desktop")).ok()
    }

    fn add_launcher(&self) -> PathBuf {
        let launcher = self.0.join(".local/bin/auralune");
        std::fs::create_dir_all(launcher.parent().unwrap()).unwrap();
        std::fs::write(&launcher, "#!/bin/sh\n").unwrap();
        launcher
    }

    fn sync(&self, kind: InstallKind, appimage: Option<&str>, packaged: bool) {
        sync_menu_entry(&self.0, kind, appimage.map(Path::new), packaged);
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn managed_appimage_entry_starts_the_launcher_by_absolute_path() {
    let home = Home::new("managed");
    let launcher = home.add_launcher();
    let appimage = home.0.join(".local/share/auralune/auralune.AppImage");

    home.sync(InstallKind::AppImageManaged, appimage.to_str(), false);

    let expected = ENTRY.replace(
        "Exec=auralune %U",
        &format!("Exec=\"{}\" %U", launcher.display()),
    );
    assert_eq!(home.read().unwrap(), expected);
    assert!(!home.entry("auralune-desktop.desktop").exists());
}

#[test]
fn managed_appimage_without_its_launcher_is_started_directly() {
    let home = Home::new("managed_no_launcher");

    home.sync(
        InstallKind::AppImageManaged,
        Some("/data/a.AppImage"),
        false,
    );

    assert!(
        home.read()
            .unwrap()
            .contains("\nExec=\"/data/a.AppImage\" %U\n")
    );
}

#[test]
fn loose_appimage_entry_starts_that_file_and_hides_once_it_is_gone() {
    let home = Home::new("loose");

    home.sync(
        InstallKind::AppImageOther,
        Some("/data/My Apps/Auralune.AppImage"),
        false,
    );

    assert!(home.read().unwrap().contains(
        "\nExec=\"/data/My Apps/Auralune.AppImage\" %U\nTryExec=/data/My Apps/Auralune.AppImage\n"
    ));
    assert!(!home.entry("auralune-desktop.desktop").exists());
}

#[test]
fn loose_appimage_does_not_take_over_the_menu_entry_of_an_installed_app() {
    // Installed with install.sh: the entry keeps starting that copy.
    let home = Home::new("loose_beside_managed");
    let launcher = home.add_launcher();
    home.sync(InstallKind::AppImageOther, Some("/data/a.AppImage"), false);
    let entry = home.read().unwrap();
    assert!(entry.contains(&format!("\nExec=\"{}\" %U\n", launcher.display())));

    // Installed from a package: an entry in the home folder would hide the package's own.
    let home = Home::new("loose_beside_package");
    home.sync(InstallKind::AppImageOther, Some("/data/a.AppImage"), true);
    assert_eq!(home.read(), None);
}

#[test]
fn system_packages_and_the_portable_archive_leave_no_entry() {
    let home = Home::new("system");
    home.sync(InstallKind::System, None, false);
    assert_eq!(home.read(), None);
    assert!(!home.entry("auralune-desktop.desktop").exists());

    // Also the entry of a loose AppImage that was used before the package was installed.
    home.sync(InstallKind::AppImageOther, Some("/data/a.AppImage"), false);
    assert!(home.read().is_some());
    home.sync(InstallKind::System, None, true);
    assert_eq!(home.read(), None);
}

#[test]
fn system_packages_keep_entries_that_are_not_ours_to_remove() {
    let home = Home::new("system_custom");
    let custom = ENTRY.replace("Name=Auralune", "Name=My player");
    std::fs::write(home.entry("auralune.desktop"), &custom).unwrap();
    std::fs::write(home.entry("auralune-desktop.desktop"), &custom).unwrap();
    home.sync(InstallKind::System, None, false);
    assert_eq!(home.read().unwrap(), custom);
    assert!(home.entry("auralune-desktop.desktop").exists());

    // The entry of a copy installed with install.sh next to the package.
    let home = Home::new("system_beside_managed");
    home.add_launcher();
    home.sync(InstallKind::System, None, false);
    assert!(home.read().is_some());
}

#[test]
fn dev_builds_and_flatpak_do_not_touch_the_menu() {
    for kind in [InstallKind::DevServer, InstallKind::Flatpak] {
        let home = Home::new("untouched");
        home.sync(kind, None, false);
        assert_eq!(home.read().unwrap(), ENTRY);
        assert!(home.entry("auralune-desktop.desktop").exists());
    }
}

#[test]
fn exec_paths_are_escaped_for_the_desktop_entry_format() {
    // Quoted argument first (`"`, `` ` ``, `$`, `\`), then the backslashes of the value itself.
    assert_eq!(
        exec_lines(Path::new("/a b/100%/$x`\"\\.AppImage"), false).unwrap(),
        r#"Exec="/a b/100%%/\\$x\\`\\"\\\\.AppImage" %U"#
    );
    assert_eq!(exec_lines(Path::new("/a\nExec=evil"), true), None);
}

#[test]
fn an_appimage_variable_inherited_from_another_app_is_ignored() {
    let mount = temp_test_dir("mount");
    let exe = mount.join("usr/bin/auralune-desktop");
    std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
    std::fs::write(&exe, "").unwrap();
    let appimage = Path::new("/data/a.AppImage");

    assert_eq!(
        own_appimage(Some(appimage), Some(&mount), &exe),
        Some(appimage)
    );
    assert_eq!(
        own_appimage(Some(appimage), Some(&mount), Path::new("/usr/bin/env")),
        None
    );
    assert_eq!(own_appimage(Some(appimage), None, &exe), None);
    let _ = std::fs::remove_dir_all(&mount);
}
