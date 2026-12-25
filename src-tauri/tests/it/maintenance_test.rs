//! Safety copies, and the work that is done at the next start.

use auralune_desktop::commands::backup::{InterfacePreferences, create_backup_file};
use auralune_desktop::commands::integrations::search::secrets::forget_sign_ins;
use auralune_desktop::commands::maintenance::ResetTarget;
use auralune_desktop::commands::maintenance::jobs::{
    InterfaceScope, MaintenanceResult, PendingJob, put_job, take_result,
};
use auralune_desktop::commands::maintenance::safety_copies::{
    CopyReason, delete_copy, find_copy, list_copies, make_copy,
};
use auralune_desktop::platform::secrets::SecretStore;
use auralune_desktop::setup::app_init::DATABASE_FILE;
use auralune_desktop::setup::pending_maintenance::open_database;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use storage::{BackupPart, Database, RestoreMode};

/// An app data directory of its own per test, removed afterwards.
struct DataDir(PathBuf);

impl DataDir {
    fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune-maintenance-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    /// Starts the app as far as the database.
    async fn start(&self) -> Database {
        open_database(&self.0).await.unwrap()
    }

    /// Quits with `job` left to do, starts again and returns what became of it.
    async fn restart_with(&self, db: Database, job: PendingJob) -> (Database, MaintenanceResult) {
        db.close().await;
        put_job(&self.0, &job).unwrap();
        let db = self.start().await;
        (db, take_result(&self.0).unwrap())
    }
}

impl Drop for DataDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn interface(scale: &str) -> InterfacePreferences {
    let mut preferences = InterfacePreferences::default();
    preferences
        .settings
        .insert("auralune_ui_scale".to_string(), scale.to_string());
    preferences
}

async fn copy_now(db: &Database, dir: &Path, reason: CopyReason) -> String {
    make_copy(db, dir, reason, interface("1.2"), None)
        .await
        .unwrap();
    list_copies(dir)[0].file_name.clone()
}

async fn language(db: &Database) -> Option<String> {
    db.get_app_setting("app_language").await.unwrap()
}

#[tokio::test]
async fn a_safety_copy_brings_everything_back() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.create_playlist("Mix").await.unwrap();
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetEverything).await;

    let reset = PendingJob::Reset {
        target: ResetTarget::Everything,
    };
    let (db, result) = dir.restart_with(db, reset).await;
    assert_eq!(result.error, None);
    assert_eq!(result.clear, [InterfaceScope::Everything]);
    assert_eq!(language(&db).await, None);

    let (db, result) = dir
        .restart_with(db, PendingJob::RestoreCopy { file_name })
        .await;
    assert_eq!(result.error, None);
    assert_eq!(result.interface, interface("1.2"));
    assert_eq!(
        result.clear,
        [InterfaceScope::Settings, InterfaceScope::Sound]
    );
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    assert_eq!(db.list_playlists().await.unwrap().len(), 1);

    // The job was done once and the swap left nothing behind.
    db.close().await;
    let db = dir.start().await;
    assert!(take_result(&dir.0).is_none());
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    let leftovers: Vec<_> = std::fs::read_dir(&dir.0)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.contains(".previous") || name.contains(".incoming"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
}

#[tokio::test]
async fn an_unusable_copy_changes_nothing() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    std::fs::write(find_copy(&dir.0, &file_name).unwrap(), "damaged").unwrap();

    let (db, result) = dir
        .restart_with(db, PendingJob::RestoreCopy { file_name })
        .await;
    assert!(result.error.is_some());
    assert!(result.clear.is_empty());
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
}

#[tokio::test]
async fn a_restore_that_was_cut_short_is_undone() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.close().await;
    // Stopped after the old file moved out and before the new one moved in.
    std::fs::rename(
        dir.0.join(DATABASE_FILE),
        dir.0.join(format!("{DATABASE_FILE}.previous")),
    )
    .unwrap();
    std::fs::write(dir.0.join(format!("{DATABASE_FILE}.incoming")), "half").unwrap();

    assert_eq!(language(&dir.start().await).await.as_deref(), Some("pl"));
    assert!(!dir.0.join(format!("{DATABASE_FILE}.incoming")).exists());
}

#[tokio::test]
async fn resetting_the_sound_leaves_the_settings() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.set_app_setting("bass_boost", "3").await.unwrap();
    let job = PendingJob::Reset {
        target: ResetTarget::Sound,
    };
    let (db, result) = dir.restart_with(db, job).await;
    assert_eq!(result.clear, [InterfaceScope::Sound]);
    assert_eq!(db.get_app_setting("bass_boost").await.unwrap(), None);
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
}

/// A keyring that takes its time, or whose password prompt is dismissed.
#[derive(Default)]
struct SlowStore {
    delay: Duration,
    refuses: bool,
    deleted: Mutex<Vec<String>>,
}

impl SecretStore for SlowStore {
    fn get(&self, _key: &str) -> Option<String> {
        None
    }

    fn set(&self, _key: &str, _value: &str) -> bool {
        true
    }

    fn delete(&self, key: &str) -> bool {
        std::thread::sleep(self.delay);
        self.deleted.lock().unwrap().push(key.to_string());
        !self.refuses
    }
}

#[tokio::test]
async fn only_resetting_everything_removes_the_sign_in_files() {
    let dir = DataDir::new();
    let fallback = dir.0.join("providers").join(".secrets.json");
    std::fs::create_dir_all(fallback.parent().unwrap()).unwrap();
    std::fs::write(&fallback, "{}").unwrap();
    for (target, signs_out) in [
        (ResetTarget::Settings, false),
        (ResetTarget::Everything, true),
    ] {
        put_job(&dir.0, &PendingJob::Reset { target }).unwrap();
        open_database(&dir.0).await.unwrap().close().await;
        assert_eq!(!fallback.exists(), signs_out);
    }
}

#[tokio::test]
async fn sign_ins_are_forgotten_unless_the_keyring_is_locked() {
    let open: &'static SlowStore = Box::leak(Box::default());
    forget_sign_ins(open, Duration::from_secs(10))
        .await
        .unwrap();
    assert_eq!(open.deleted.lock().unwrap().len(), 3);

    let locked: &'static SlowStore = Box::leak(Box::new(SlowStore {
        delay: Duration::from_millis(200),
        ..SlowStore::default()
    }));
    assert!(
        forget_sign_ins(locked, Duration::from_millis(10))
            .await
            .is_err()
    );

    let refusing: &'static SlowStore = Box::leak(Box::new(SlowStore {
        refuses: true,
        ..SlowStore::default()
    }));
    assert!(
        forget_sign_ins(refusing, Duration::from_secs(10))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn settings_and_sound_of_a_backup_are_restored_at_the_start() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.set_app_setting("bass_boost", "3").await.unwrap();
    let parts = BTreeSet::from([BackupPart::Settings, BackupPart::Sound]);
    let file_name = "pending-restore.auralune-backup".to_string();
    create_backup_file(
        &db,
        dir.0.clone(),
        dir.0.join(&file_name),
        parts,
        interface("0.9"),
    )
    .await
    .unwrap();
    db.set_app_setting("app_language", "de").await.unwrap();
    db.set_app_setting("bass_boost", "9").await.unwrap();

    let job = PendingJob::RestoreBackup {
        file_name: file_name.clone(),
        parts: BTreeSet::from([BackupPart::Settings]),
        mode: RestoreMode::Replace,
    };
    let (db, result) = dir.restart_with(db, job).await;
    assert_eq!(result.error, None);
    assert_eq!(result.clear, [InterfaceScope::Settings]);
    assert_eq!(result.interface, interface("0.9"));
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    assert_eq!(
        db.get_app_setting("bass_boost").await.unwrap().as_deref(),
        Some("9")
    );
    assert!(!dir.0.join(file_name).exists());
}

#[tokio::test]
async fn the_newest_copies_are_kept_and_the_one_in_use_is_spared() {
    let dir = DataDir::new();
    let db = dir.start().await;
    let first = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    // A copy of the library scan has its own limit.
    std::fs::write(dir.0.join("backups/library-pre-watch-5.db"), "x").unwrap();
    std::fs::write(dir.0.join("backups/notes.db"), "x").unwrap();
    for _ in 0..5 {
        make_copy(
            &db,
            &dir.0,
            CopyReason::RestoreCopy,
            interface("1"),
            Some(first.clone()),
        )
        .await
        .unwrap();
    }
    let copies = list_copies(&dir.0);
    assert_eq!(copies.len(), 7);
    let of = |name: &str| copies.iter().find(|c| c.file_name == name).unwrap();
    assert_eq!(of(&first).reason, CopyReason::ResetPlays);
    let watched = of("library-pre-watch-5.db");
    assert_eq!(
        (watched.reason, watched.created_at),
        (CopyReason::WatchedFolders, 5)
    );

    copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    let names: Vec<_> = list_copies(&dir.0)
        .into_iter()
        .map(|c| c.file_name)
        .collect();
    assert_eq!(names.len(), 6);
    assert!(!names.contains(&first));

    // Five copies with their details, the copy of the scan and the file that is none.
    let files = std::fs::read_dir(dir.0.join("backups")).unwrap().count();
    assert_eq!(files, 5 * 2 + 2);
}

#[test]
fn only_listed_copies_can_be_named() {
    let dir = DataDir::new();
    std::fs::create_dir_all(dir.0.join("backups")).unwrap();
    std::fs::write(dir.0.join(DATABASE_FILE), "x").unwrap();
    std::fs::write(dir.0.join("backups/safety-7.db"), "x").unwrap();
    for name in [
        "../auralune_library.db",
        DATABASE_FILE,
        "",
        "safety-7.db/../../auralune_library.db",
    ] {
        assert!(delete_copy(&dir.0, name).is_err(), "{name}");
    }
    assert!(dir.0.join(DATABASE_FILE).exists());
    delete_copy(&dir.0, "safety-7.db").unwrap();
    assert!(list_copies(&dir.0).is_empty());
}
