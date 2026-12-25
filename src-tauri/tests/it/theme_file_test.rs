//! Theme files: exporting one theme, importing it, and what happens when its id is taken.

use auralune_desktop::commands::backup::{
    InterfacePreferences, create_backup_file, export_theme_file, import_theme_file,
};
#[cfg(unix)]
use auralune_desktop::commands::error::ErrorCode;
use auralune_desktop::media_protocol::background_url;
use auralune_desktop::platform::dialogs::zenity_filter;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use storage::{BackupPart, Database};

/// A folder of its own per test, removed afterwards.
struct TestDir(PathBuf);

impl TestDir {
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-theme-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn store_wallpaper(data_dir: &Path, bytes: &[u8]) -> String {
    let name = format!("{}.png", hex::encode(Sha256::digest(bytes)));
    std::fs::create_dir_all(data_dir.join("backgrounds")).unwrap();
    std::fs::write(data_dir.join("backgrounds").join(&name), bytes).unwrap();
    name
}

/// A library whose default theme has the wallpaper `bytes`, and the file that theme was exported to.
async fn exported_theme(dir: &TestDir, bytes: &[u8]) -> PathBuf {
    let db = Database::new_in_memory().await.unwrap();
    let data = dir.path("old");
    let mut theme = domain::builtin_theme(domain::DEFAULT_THEME_ID).unwrap();
    theme.background_ref = Some(background_url(&store_wallpaper(&data, bytes)));
    db.save_theme(&theme).await.unwrap();
    // Save dialogs may return a name without its ending.
    let path = export_theme_file(&db, data, &theme.id, dir.path("shared"))
        .await
        .unwrap();
    assert!(path.ends_with("shared.auralune-theme"));
    path.into()
}

/// The document portal grants one name. A file with the ending added would never reach the user.
#[cfg(unix)]
#[tokio::test]
async fn a_name_from_the_flatpak_portal_does_not_get_its_ending_added() {
    let dir = TestDir::new("portal");
    let db = Database::new_in_memory().await.unwrap();
    let theme = domain::builtin_theme(domain::DEFAULT_THEME_ID).unwrap();
    db.save_theme(&theme).await.unwrap();

    let destination = PathBuf::from("/run/flatpak/doc/6e1c2a/shared");
    let err = export_theme_file(&db, dir.path("data"), &theme.id, destination)
        .await
        .unwrap_err();

    assert_eq!(err.code, ErrorCode::Validation);
    assert!(err.message.contains(".auralune-theme"), "{}", err.message);
}

#[tokio::test]
async fn an_imported_theme_never_replaces_one_that_is_here() {
    let dir = TestDir::new("copy");
    let file = exported_theme(&dir, b"wallpaper").await;
    let db = Database::new_in_memory().await.unwrap();
    let data = dir.path("new");

    let imported = import_theme_file(&db, data.clone(), file.clone())
        .await
        .unwrap();

    assert_eq!(imported.theme.id, "cyber-kitsune-2");
    assert_eq!(imported.theme.name, "Cyber-Kitsune (2)");
    assert!(!imported.wallpaper_missing);
    assert_eq!(
        db.get_theme(domain::DEFAULT_THEME_ID).await.unwrap(),
        domain::builtin_theme(domain::DEFAULT_THEME_ID)
    );
    assert_eq!(
        db.get_app_setting("active_theme_id").await.unwrap(),
        Some("cyber-kitsune-2".to_string())
    );
    assert_eq!(
        std::fs::read_dir(data.join("backgrounds")).unwrap().count(),
        1
    );

    // The same file again gives the same theme, not another copy.
    let themes = db.list_themes().await.unwrap().len();
    let again = import_theme_file(&db, data, file).await.unwrap();
    assert_eq!(again.theme, imported.theme);
    assert_eq!(db.list_themes().await.unwrap().len(), themes);
}

#[tokio::test]
async fn a_theme_whose_wallpaper_is_lost_says_so() {
    let dir = TestDir::new("lost");
    let db = Database::new_in_memory().await.unwrap();
    let mut theme = domain::builtin_theme(domain::DEFAULT_THEME_ID).unwrap();
    theme.id = "mine".to_string();
    theme.background_ref = Some(background_url(&format!("{}.png", "a".repeat(64))));
    db.save_theme(&theme).await.unwrap();
    let file = export_theme_file(&db, dir.path("old"), "mine", dir.path("a.auralune-theme"))
        .await
        .unwrap();

    let new = Database::new_in_memory().await.unwrap();
    let imported = import_theme_file(&new, dir.path("new"), file.into())
        .await
        .unwrap();
    assert!(imported.wallpaper_missing);
    assert_eq!(imported.theme.background_ref, None);
}

#[tokio::test]
async fn a_whole_backup_is_not_imported_as_a_theme() {
    let dir = TestDir::new("backup");
    let db = Database::new_in_memory().await.unwrap();
    let file = dir.path("all.auralune-backup");
    create_backup_file(
        &db,
        dir.path("data"),
        file.clone(),
        BTreeSet::from([BackupPart::Themes]),
        InterfacePreferences::default(),
    )
    .await
    .unwrap();
    assert!(
        import_theme_file(&db, dir.path("data"), file)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_file_the_save_dialog_did_not_ask_about_is_kept() {
    let dir = TestDir::new("keep");
    let file = exported_theme(&dir, b"wallpaper").await;
    let before = std::fs::read(&file).unwrap();
    let db = Database::new_in_memory().await.unwrap();
    let export = |name| {
        export_theme_file(
            &db,
            dir.path("data"),
            domain::DEFAULT_THEME_ID,
            dir.path(name),
        )
    };
    assert!(export("shared").await.is_err());
    assert_eq!(std::fs::read(&file).unwrap(), before);
    // With the full name the dialog has asked.
    export("shared.auralune-theme").await.unwrap();
    assert_ne!(std::fs::read(&file).unwrap(), before);
}

#[tokio::test]
async fn deleting_the_active_theme_goes_back_to_the_default() {
    let db = Database::new_in_memory().await.unwrap();
    let mut theme = domain::builtin_theme(domain::DEFAULT_THEME_ID).unwrap();
    theme.id = "mine".to_string();
    db.save_theme(&theme).await.unwrap();
    db.set_app_setting("active_theme_id", "mine").await.unwrap();

    assert!(db.delete_theme("mine").await.unwrap());
    assert!(!db.delete_theme("mine").await.unwrap());
    assert_eq!(db.get_theme("mine").await.unwrap(), None);
    assert_eq!(
        db.get_app_setting("active_theme_id").await.unwrap(),
        Some(domain::DEFAULT_THEME_ID.to_string())
    );
}

#[test]
fn file_filters_are_put_in_the_order_zenity_reads() {
    assert_eq!(
        zenity_filter("*.auralune-theme *.json|Theme"),
        "Theme | *.auralune-theme *.json"
    );
}
