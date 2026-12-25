//! Safety copies, and the work that is done at the next start.

use auralune_desktop::commands::backup::{
    InterfacePreferences, create_backup_file, prepare_restore,
};
use auralune_desktop::commands::error::ErrorCode;
use auralune_desktop::commands::integrations::search::secrets::forget_sign_ins;
use auralune_desktop::commands::maintenance::ResetTarget;
#[cfg(unix)]
use auralune_desktop::commands::maintenance::jobs::take_job;
use auralune_desktop::commands::maintenance::jobs::{
    InterfaceScope, MaintenanceResult, PendingJob, put_job, take_result,
};
use auralune_desktop::commands::maintenance::safety_copies::{
    CopyReason, delete_copy, find_copy, list_checked_copies, list_copies, make_copy,
    make_copy_of_damaged,
};
use auralune_desktop::platform::secrets::SecretStore;
use auralune_desktop::setup::app_init::DATABASE_FILE;
use auralune_desktop::setup::pending_maintenance::open_database;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};
use std::collections::BTreeSet;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use storage::{BackupPart, Database, RestoreMode};

/// An app data directory of its own per test, removed afterwards.
pub(crate) struct DataDir(pub(crate) PathBuf);

impl DataDir {
    pub(crate) fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune-maintenance-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    /// Starts the app as far as the database.
    pub(crate) async fn start(&self) -> Database {
        open_database(&self.0).await.unwrap()
    }

    /// Quits with `job` left to do, starts again and returns what became of it.
    async fn restart_with(&self, db: Database, job: PendingJob) -> (Database, MaintenanceResult) {
        db.close().await;
        put_job(&self.0, &job).unwrap();
        let db = self.start().await;
        (db, take_result(&self.0).unwrap())
    }

    /// The database file, or one that belongs to it by its name.
    pub(crate) fn db_file(&self, suffix: &str) -> PathBuf {
        self.0.join(format!("{DATABASE_FILE}{suffix}"))
    }

    fn move_db_file(&self, from: &str, to: &str) {
        std::fs::rename(self.db_file(from), self.db_file(to)).unwrap();
    }

    /// Writes garbage over the first page of a table or index. Nothing may have the database open.
    pub(crate) async fn damage(&self, name: &str) {
        let mut conn = SqliteConnectOptions::new()
            .filename(self.db_file(""))
            .read_only(true)
            .connect()
            .await
            .unwrap();
        let root: i64 = sqlx::query_scalar("SELECT rootpage FROM sqlite_schema WHERE name = ?1;")
            .bind(name)
            .fetch_one(&mut conn)
            .await
            .unwrap();
        let page: i64 = sqlx::query_scalar("PRAGMA page_size;")
            .fetch_one(&mut conn)
            .await
            .unwrap();
        conn.close().await.unwrap();

        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .open(self.db_file(""))
            .unwrap();
        file.seek(SeekFrom::Start(((root - 1) * page) as u64))
            .unwrap();
        file.write_all(&vec![0xAB; page as usize]).unwrap();
    }

    /// Files of a swap that did not end.
    fn leftovers(&self) -> Vec<String> {
        std::fs::read_dir(&self.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|name| name.contains(".previous") || name.contains(".incoming"))
            .collect()
    }

    /// Switches to Polish and returns what is on the disk when the app is killed right then: the
    /// change is only in the write-ahead log. The files are copied because Windows does not
    /// rename open ones.
    async fn killed_after_switching_to_polish(&self, db: Database) -> Self {
        // Everything up to now goes into the main file.
        db.close().await;
        let db = self.start().await;
        db.set_app_setting("app_language", "pl").await.unwrap();
        let (killed, without_log) = (Self::new(), Self::new());
        for suffix in ["", "-wal"] {
            std::fs::copy(self.db_file(suffix), killed.db_file(suffix)).unwrap();
        }
        std::fs::copy(self.db_file(""), without_log.db_file("")).unwrap();
        std::fs::create_dir_all(killed.0.join("backups")).unwrap();
        for copy in list_copies(&self.0) {
            let name = Path::new("backups").join(copy.file_name);
            std::fs::copy(self.0.join(&name), killed.0.join(&name)).unwrap();
        }
        db.close().await;

        assert!(std::fs::metadata(killed.db_file("-wal")).unwrap().len() > 0);
        let without_log = without_log.start().await;
        assert_ne!(language(&without_log).await.as_deref(), Some("pl"));
        without_log.close().await;
        killed
    }
}

impl Drop for DataDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(crate) fn interface(scale: &str) -> InterfacePreferences {
    let mut preferences = InterfacePreferences::default();
    preferences
        .settings
        .insert("auralune_ui_scale".to_string(), scale.to_string());
    preferences
}

pub(crate) async fn copy_now(db: &Database, dir: &Path, reason: CopyReason) -> String {
    make_copy(db, dir, reason, interface("1.2"), None)
        .await
        .unwrap();
    list_copies(dir)[0].file_name.clone()
}

pub(crate) async fn language(db: &Database) -> Option<String> {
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
    assert_eq!(dir.leftovers(), [""; 0]);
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
async fn a_restore_cut_short_brings_the_write_ahead_log_back() {
    let dir = DataDir::new();
    let killed = dir
        .killed_after_switching_to_polish(dir.start().await)
        .await;
    killed.move_db_file("", ".previous");
    killed.move_db_file("-wal", ".previous-wal");
    std::fs::write(killed.db_file(".previous-shm"), "old index").unwrap();
    std::fs::write(killed.db_file(".incoming"), "half").unwrap();

    let db = killed.start().await;
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    assert_eq!(killed.leftovers(), [""; 0]);
}

#[tokio::test]
async fn a_restore_cut_short_before_the_log_moved_is_undone() {
    let dir = DataDir::new();
    let killed = dir
        .killed_after_switching_to_polish(dir.start().await)
        .await;
    killed.move_db_file("", ".previous");

    let db = killed.start().await;
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    assert_eq!(killed.leftovers(), [""; 0]);
}

#[tokio::test]
async fn the_old_write_ahead_log_does_not_reach_the_restored_copy() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "de").await.unwrap();
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    let killed = dir.killed_after_switching_to_polish(db).await;

    put_job(&killed.0, &PendingJob::RestoreCopy { file_name }).unwrap();
    let db = killed.start().await;
    assert_eq!(take_result(&killed.0).unwrap().error, None);
    assert_eq!(language(&db).await.as_deref(), Some("de"));
    assert!(db.quick_check().await.unwrap().is_empty());
    assert_eq!(killed.leftovers(), [""; 0]);
}

#[tokio::test]
async fn an_unusable_copy_keeps_the_write_ahead_log() {
    let dir = DataDir::new();
    let db = dir.start().await;
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    let killed = dir.killed_after_switching_to_polish(db).await;
    std::fs::write(find_copy(&killed.0, &file_name).unwrap(), "damaged").unwrap();

    put_job(&killed.0, &PendingJob::RestoreCopy { file_name }).unwrap();
    let db = killed.start().await;
    assert!(take_result(&killed.0).unwrap().error.is_some());
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    assert_eq!(killed.leftovers(), [""; 0]);
}

/// A library in Polish whose restore was cut short and cannot be undone: a folder does not take
/// the place of a file, not even for root.
#[cfg(unix)]
async fn library_that_cannot_be_brought_back(dir: &DataDir) -> Vec<u8> {
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.close().await;
    dir.move_db_file("", ".previous");
    std::fs::create_dir(dir.db_file(".previous-shm")).unwrap();
    std::fs::write(dir.db_file("-shm"), "in the way").unwrap();
    std::fs::read(dir.db_file(".previous")).unwrap()
}

#[cfg(unix)]
#[tokio::test]
async fn a_library_that_cannot_be_brought_back_is_never_replaced_by_an_empty_one() {
    let dir = DataDir::new();
    let library = library_that_cannot_be_brought_back(&dir).await;

    // Trying again does no harm either.
    for _ in 0..2 {
        assert!(open_database(&dir.0).await.is_err());
        assert!(!dir.db_file("").exists());
        assert_eq!(std::fs::read(dir.db_file(".previous")).unwrap(), library);
    }

    std::fs::remove_file(dir.db_file("-shm")).unwrap();
    std::fs::remove_dir(dir.db_file(".previous-shm")).unwrap();
    assert_eq!(language(&dir.start().await).await.as_deref(), Some("pl"));
}

#[cfg(unix)]
#[tokio::test]
async fn a_waiting_library_survives_a_pending_restore_copy() {
    let dir = DataDir::new();
    let db = dir.start().await;
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.close().await;
    let library = library_that_cannot_be_brought_back(&dir).await;
    let job = PendingJob::RestoreCopy { file_name };
    put_job(&dir.0, &job).unwrap();

    assert!(open_database(&dir.0).await.is_err());
    assert!(!dir.db_file("").exists());
    assert_eq!(std::fs::read(dir.db_file(".previous")).unwrap(), library);
    assert_eq!(take_job(&dir.0), Some(job));
}

#[cfg(unix)]
#[tokio::test]
async fn a_restore_that_fails_and_cannot_be_undone_does_not_start_empty() {
    let dir = DataDir::new();
    let db = dir.start().await;
    let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.close().await;
    let library = std::fs::read(dir.db_file("")).unwrap();
    std::fs::create_dir(dir.db_file(".previous-shm")).unwrap();
    std::fs::write(dir.db_file("-shm"), "in the way").unwrap();
    let job = PendingJob::RestoreCopy { file_name };
    put_job(&dir.0, &job).unwrap();

    assert!(open_database(&dir.0).await.is_err());
    assert!(!dir.db_file("").exists());
    assert_eq!(std::fs::read(dir.db_file(".previous")).unwrap(), library);

    // The next start that works tells the listener.
    std::fs::remove_file(dir.db_file("-shm")).unwrap();
    std::fs::remove_dir(dir.db_file(".previous-shm")).unwrap();
    assert_eq!(language(&dir.start().await).await.as_deref(), Some("pl"));
    let result = take_result(&dir.0).unwrap();
    assert_eq!(result.job, job);
    assert!(result.error.is_some());
    assert_eq!(result.clear, []);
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

/// A backup of everything outside the data directory, which has no safety copies yet.
async fn backup_beside(db: &Database, dir: &DataDir, elsewhere: &DataDir) -> PathBuf {
    let file = elsewhere.0.join("mine.auralune-backup");
    create_backup_file(
        db,
        dir.0.clone(),
        file.clone(),
        BackupPart::ALL.into_iter().collect(),
        interface("0.9"),
    )
    .await
    .unwrap();
    file
}

fn file_names(dir: &Path) -> BTreeSet<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect()
}

#[tokio::test]
async fn a_restore_that_needs_a_restart_is_refused_before_anything_is_written() {
    let (dir, elsewhere) = (DataDir::new(), DataDir::new());
    let db = dir.start().await;
    db.set_app_setting("bass_boost", "3").await.unwrap();
    let backup = backup_beside(&db, &dir, &elsewhere).await;
    let before = file_names(&dir.0);

    for parts in [
        BTreeSet::from([BackupPart::Sound]),
        BTreeSet::from([BackupPart::Playlists, BackupPart::Settings]),
    ] {
        let error = prepare_restore(&db, &dir.0, backup.clone(), &parts, interface("1"), true)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Validation);
        assert_eq!(file_names(&dir.0), before);
    }

    // Without the update the same restore is made ready.
    let parts = BTreeSet::from([BackupPart::Sound]);
    let staged = prepare_restore(&db, &dir.0, backup, &parts, interface("1"), false)
        .await
        .unwrap();
    assert_eq!(staged.as_deref(), Some("pending-restore.auralune-backup"));
    assert!(dir.0.join(staged.unwrap()).is_file());
    assert_eq!(list_copies(&dir.0).len(), 1);
}

#[tokio::test]
async fn parts_restored_live_ignore_a_waiting_update() {
    let (dir, elsewhere) = (DataDir::new(), DataDir::new());
    let db = dir.start().await;
    db.create_playlist("Mix").await.unwrap();
    let backup = backup_beside(&db, &dir, &elsewhere).await;

    let parts = BTreeSet::from([BackupPart::Playlists]);
    let staged = prepare_restore(&db, &dir.0, backup, &parts, interface("1"), true)
        .await
        .unwrap();
    assert_eq!(staged, None);
    let copies = list_copies(&dir.0);
    assert_eq!(copies.len(), 1);
    assert_eq!(copies[0].reason, CopyReason::RestoreBackup);
}

#[tokio::test]
async fn a_restore_without_a_safety_copy_leaves_no_backup_behind() {
    let (dir, elsewhere) = (DataDir::new(), DataDir::new());
    let db = dir.start().await;
    db.set_app_setting("bass_boost", "3").await.unwrap();
    let backup = backup_beside(&db, &dir, &elsewhere).await;
    // SQLite cannot make a copy then.
    db.close().await;

    let parts = BTreeSet::from([BackupPart::Sound]);
    let prepared = prepare_restore(&db, &dir.0, backup.clone(), &parts, interface("1"), false);
    assert!(prepared.await.is_err());
    assert!(!dir.0.join("pending-restore.auralune-backup").exists());
    assert!(backup.is_file());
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

/// Keeps a copy as the repair does and returns its path.
async fn copy_of_damaged(db: &Database, dir: &Path) -> PathBuf {
    make_copy_of_damaged(db, dir, CopyReason::RepairDatabase, interface("1.2"), None)
        .await
        .unwrap();
    let copies = list_copies(dir);
    assert_eq!(copies.len(), 1);
    assert_eq!(copies[0].reason, CopyReason::RepairDatabase);
    find_copy(dir, &copies[0].file_name).unwrap()
}

/// The language in a copy, read from another copy of it.
async fn language_in(copy: &Path) -> Option<String> {
    let dir = DataDir::new();
    std::fs::copy(copy, dir.db_file("")).unwrap();
    let db = dir.start().await;
    let found = language(&db).await;
    db.close().await;
    found
}

#[tokio::test]
async fn a_database_sqlite_cannot_copy_is_kept_as_it_is() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.close().await;

    let reason = CopyReason::RepairDatabase;
    assert!(
        make_copy(&db, &dir.0, reason, interface("1.2"), None)
            .await
            .is_err()
    );
    assert!(list_copies(&dir.0).is_empty());

    let copy = copy_of_damaged(&db, &dir.0).await;
    assert_eq!(
        std::fs::read(&copy).unwrap(),
        std::fs::read(dir.db_file("")).unwrap()
    );
    let details = std::fs::read(copy.with_extension("json")).unwrap();
    let details: serde_json::Value = serde_json::from_slice(&details).unwrap();
    assert_eq!(
        details["interface"],
        serde_json::to_value(interface("1.2")).unwrap()
    );
    // SQLite could not copy it because it is closed, not because of damage.
    assert_eq!(details["damaged"], false);
    // The copy and its details: no half-written file stays.
    let files = std::fs::read_dir(dir.0.join("backups")).unwrap().count();
    assert_eq!(files, 2);
}

#[tokio::test]
async fn a_healthy_database_is_copied_the_normal_way() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();

    let copy = copy_of_damaged(&db, &dir.0).await;
    Database::check_file(&copy).await.unwrap();
    assert_eq!(language_in(&copy).await.as_deref(), Some("pl"));
}

#[tokio::test]
async fn the_raw_copy_has_the_latest_changes() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.close().await;
    dir.damage("sqlite_sequence").await;

    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    // The change is not in the main file yet, and SQLite cannot copy it.
    assert!(std::fs::metadata(dir.db_file("-wal")).unwrap().len() > 0);
    let reason = CopyReason::RepairDatabase;
    assert!(
        make_copy(&db, &dir.0, reason, interface("1.2"), None)
            .await
            .is_err()
    );

    let copy = copy_of_damaged(&db, &dir.0).await;
    assert_eq!(language_in(&copy).await.as_deref(), Some("pl"));
}

/// What the listener can do in the settings when the app starts with a damaged table.
#[tokio::test]
async fn a_safety_copy_can_replace_a_library_with_a_damaged_table() {
    for table in ["playlists", "tracks", "themes", "app_settings"] {
        let dir = DataDir::new();
        let db = dir.start().await;
        db.set_app_setting("app_language", "pl").await.unwrap();
        db.create_playlist("Mix").await.unwrap();
        let file_name = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
        db.close().await;
        dir.damage(table).await;

        let db = dir.start().await;
        assert!(!db.inspect().await.damage.is_empty(), "{table}");
        // As `repair_database` does. It cannot mend a table, and says so.
        make_copy_of_damaged(
            &db,
            &dir.0,
            CopyReason::RepairDatabase,
            interface("1.2"),
            None,
        )
        .await
        .unwrap();
        assert!(db.repair().await.is_err(), "{table}");
        assert!(!db.inspect().await.damage.is_empty(), "{table}");
        assert_eq!(list_copies(&dir.0).len(), 2, "{table}");

        // As `restore_safety_copy` does, which keeps the damaged library as well.
        make_copy_of_damaged(
            &db,
            &dir.0,
            CopyReason::RestoreCopy,
            interface("1.2"),
            Some(file_name.clone()),
        )
        .await
        .unwrap();
        let (db, result) = dir
            .restart_with(db, PendingJob::RestoreCopy { file_name })
            .await;
        assert_eq!(result.error, None, "{table}");
        assert!(db.inspect().await.is_ok(), "{table}");
        assert_eq!(language(&db).await.as_deref(), Some("pl"), "{table}");
        assert_eq!(db.list_playlists().await.unwrap().len(), 1, "{table}");
        assert_eq!(dir.leftovers(), [""; 0], "{table}");
        assert_eq!(list_copies(&dir.0).len(), 3, "{table}");
    }
}

#[tokio::test]
async fn without_any_copy_the_error_says_nothing_was_changed() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.close().await;
    std::fs::remove_file(dir.db_file("")).unwrap();

    let reason = CopyReason::RepairDatabase;
    let error = make_copy_of_damaged(&db, &dir.0, reason, interface("1.2"), None)
        .await
        .unwrap_err();
    assert!(error.message.contains("Nothing was changed"), "{error}");
    let files = std::fs::read_dir(dir.0.join("backups")).unwrap().count();
    assert_eq!(files, 0);
}

#[tokio::test]
async fn the_raw_copy_spares_the_one_in_use() {
    let dir = DataDir::new();
    let db = dir.start().await;
    let in_use = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    let next = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.close().await;

    for _ in 0..5 {
        make_copy_of_damaged(
            &db,
            &dir.0,
            CopyReason::RestoreCopy,
            interface("1"),
            Some(in_use.clone()),
        )
        .await
        .unwrap();
    }
    let names: Vec<_> = list_copies(&dir.0)
        .into_iter()
        .map(|c| c.file_name)
        .collect();
    assert_eq!(names.len(), 6);
    assert!(names.contains(&in_use));
    assert!(!names.contains(&next));
}

/// Puts the closed database into the list as a copy of an older version, which did not note
/// whether it is damaged.
fn put_old_copy(dir: &DataDir, created_at: i64) -> String {
    let name = format!("safety-{created_at}.db");
    std::fs::create_dir_all(dir.0.join("backups")).unwrap();
    std::fs::copy(dir.db_file(""), dir.0.join("backups").join(&name)).unwrap();
    name
}

#[tokio::test]
async fn damaged_copies_do_not_push_out_good_ones() {
    let dir = DataDir::new();
    dir.start().await.close().await;
    let good: Vec<_> = (1..=6).map(|n| put_old_copy(&dir, n)).collect();
    dir.damage("playlists").await;
    let damaged: Vec<_> = (11..=14).map(|n| put_old_copy(&dir, n)).collect();

    let names = || -> Vec<_> {
        let copies = list_copies(&dir.0).into_iter();
        copies.map(|c| c.file_name).collect()
    };
    let db = dir.start().await;
    make_copy_of_damaged(
        &db,
        &dir.0,
        CopyReason::RepairDatabase,
        interface("1"),
        None,
    )
    .await
    .unwrap();
    db.close().await;

    // The five newest good ones, and the two newest damaged ones.
    let after = names();
    assert_eq!(after.len(), 7, "{after:?}");
    assert!(good[1..].iter().all(|name| after.contains(name)));
    assert_eq!(after[1], damaged[3]);
    let details = dir.0.join("backups").join(&after[0]).with_extension("json");
    let details: serde_json::Value =
        serde_json::from_slice(&std::fs::read(details).unwrap()).unwrap();
    assert_eq!(details["damaged"], true);
    // Checking the copies leaves nothing beside them.
    let files = std::fs::read_dir(dir.0.join("backups")).unwrap().count();
    assert_eq!(files, 7 + 1);
}

#[tokio::test]
async fn the_list_says_which_copies_are_damaged() {
    let dir = DataDir::new();
    dir.start().await.close().await;
    let good = put_old_copy(&dir, 1);
    dir.damage("playlists").await;
    let damaged = put_old_copy(&dir, 2);
    let without_details = put_old_copy(&dir, 3);
    // Only SQLite writes the copies of the scans, so these need no check.
    std::fs::write(dir.0.join("backups/library-pre-watch-4.db"), "x").unwrap();
    let details_of = |name: &str| dir.0.join("backups").join(name).with_extension("json");
    for name in [&good, &damaged] {
        let details = serde_json::json!({ "reason": "reset_plays", "interface": interface("1.2") });
        std::fs::write(details_of(name), details.to_string()).unwrap();
    }

    let copies = list_checked_copies(&dir.0).await.unwrap();
    let found: Vec<_> = copies.iter().map(|c| c.damaged).collect();
    assert_eq!(found, [Some(false), Some(true), Some(true), Some(false)]);

    // The answer is kept beside the rest of the details, so it takes the time only once.
    for (name, is_damaged) in [(&good, false), (&damaged, true)] {
        let details = std::fs::read(details_of(name)).unwrap();
        let details: serde_json::Value = serde_json::from_slice(&details).unwrap();
        let expected = serde_json::json!({
            "reason": "reset_plays", "interface": interface("1.2"), "damaged": is_damaged,
        });
        assert_eq!(details, expected);
    }
    // Going back to a copy without details must not reset the preferences of the UI.
    assert!(!details_of(&without_details).exists());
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
