use auralune_desktop::commands::library_refresh::{
    merge_scan_roots, prune_backups, LibraryRefreshProgressDto,
};
use std::path::PathBuf;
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

#[test]
fn prune_backups_keeps_the_newest_pre_refresh_copies_only() {
    let dir = std::env::temp_dir().join(format!("auralune_backups_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let base = SystemTime::now() - Duration::from_secs(3_600);
    for i in 0..5u64 {
        let path = dir.join(format!("library-pre-refresh-{i}.db"));
        let file = std::fs::File::create(&path).unwrap();
        file.set_modified(base + Duration::from_secs(i * 60))
            .unwrap();
    }
    std::fs::write(dir.join("unrelated.db"), b"x").unwrap();
    // Folder watching keeps its own copies.
    std::fs::write(dir.join("library-pre-watch-1.db"), b"x").unwrap();

    prune_backups(&dir, "library-pre-refresh-", 3);

    let mut left: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    left.sort();
    assert_eq!(
        left,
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
