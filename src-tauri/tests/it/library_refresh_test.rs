use auralune_desktop::commands::library_refresh::{
    LibraryRefreshProgressDto, merge_scan_roots, prune_backups,
};
use auralune_desktop::commands::maintenance::jobs::{PendingJob, put_job};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

#[test]
fn scan_roots_drop_nested_folders_and_ignore_covered_ones() {
    let roots = vec![PathBuf::from("/music/anime"), PathBuf::from("/data/rips")];

    let covered = merge_scan_roots(roots.clone(), PathBuf::from("/music/anime/ef"));
    assert_eq!(covered, roots);

    let widened = merge_scan_roots(roots, PathBuf::from("/music"));
    assert_eq!(
        widened,
        vec![PathBuf::from("/data/rips"), PathBuf::from("/music")]
    );
}

/// Creates `{prefix}0.db` to `{prefix}4.db` in `dir`, the oldest first.
fn five_copies(dir: &Path, prefix: &str) {
    let base = SystemTime::now() - Duration::from_secs(3_600);
    for i in 0..5u64 {
        let file = std::fs::File::create(dir.join(format!("{prefix}{i}.db"))).unwrap();
        file.set_modified(base + Duration::from_secs(i * 60))
            .unwrap();
    }
}

fn file_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn prune_backups_keeps_the_copy_that_a_restore_is_waiting_for() {
    let data_dir =
        std::env::temp_dir().join(format!("auralune_waiting_copy_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&data_dir);
    let dir = data_dir.join("backups");
    std::fs::create_dir_all(&dir).unwrap();
    five_copies(&dir, "library-pre-watch-");
    let file_name = "library-pre-watch-0.db".to_string();
    put_job(&data_dir, &PendingJob::RestoreCopy { file_name }).unwrap();

    prune_backups(&dir, "library-pre-watch-", 3);

    assert_eq!(
        file_names(&dir),
        [
            "library-pre-watch-0.db",
            "library-pre-watch-2.db",
            "library-pre-watch-3.db",
            "library-pre-watch-4.db",
        ]
    );
    assert!(
        data_dir.join("pending-maintenance.json").exists(),
        "the restore still has to run at the next start"
    );
    let _ = std::fs::remove_dir_all(&data_dir);
}

#[test]
fn prune_backups_keeps_the_newest_pre_refresh_copies_only() {
    let dir = std::env::temp_dir().join(format!("auralune_backups_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    five_copies(&dir, "library-pre-refresh-");
    std::fs::write(dir.join("unrelated.db"), b"x").unwrap();
    // Folder watching keeps its own copies.
    std::fs::write(dir.join("library-pre-watch-1.db"), b"x").unwrap();

    prune_backups(&dir, "library-pre-refresh-", 3);

    assert_eq!(
        file_names(&dir),
        vec![
            "library-pre-refresh-2.db",
            "library-pre-refresh-3.db",
            "library-pre-refresh-4.db",
            "library-pre-watch-1.db",
            "unrelated.db",
        ]
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn refresh_progress_serializes_with_snake_case_fields() {
    let dto = LibraryRefreshProgressDto {
        running: true,
        phase: "reading-tags".into(),
        processed: 3,
        total: 10,
    };
    let json = serde_json::to_value(&dto).unwrap();
    assert_eq!(
        json,
        serde_json::json!({"running": true, "phase": "reading-tags", "processed": 3, "total": 10})
    );
}
