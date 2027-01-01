//! Folders that are awkward to walk: links, a link back to its own parent, very long paths and
//! folders that cannot be opened. A walk that misses files must never remove their rows.

use library::LibraryScanner;
#[cfg(unix)]
use library::{ScanOptions, scan_into_library};
use std::path::{Path, PathBuf};
use storage::Database;

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // Links resolve to real paths, and the temp folder may be a link or a short 8.3 name.
        Self(domain::paths::strip_verbatim_prefix(
            dir.canonicalize().unwrap(),
        ))
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn add_track(dir: &Path, name: &str) -> String {
    std::fs::create_dir_all(dir).unwrap();
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/tagged/tone.opus");
    let path = dir.join(name);
    std::fs::copy(fixture, &path).unwrap();
    path.display().to_string()
}

#[cfg(unix)]
fn link_dir(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// A junction, because creating symbolic links on Windows needs special rights.
#[cfg(windows)]
fn link_dir(target: &Path, link: &Path) {
    let output = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .args([link, target])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
}

async fn stored_paths(db: &Database) -> Vec<String> {
    let tracks = db.list_tracks().await.unwrap();
    let mut paths: Vec<String> = tracks.into_iter().map(|track| track.path).collect();
    paths.sort();
    paths
}

#[tokio::test]
async fn a_linked_folder_is_scanned_under_its_real_path() {
    let temp = TempDir::new("walk_link");
    let root = temp.0.join("library");
    let mut expected = vec![
        add_track(&root.join("album"), "1.opus"),
        add_track(&temp.0.join("elsewhere"), "2.opus"),
        add_track(&root.join("z after the link"), "3.opus"),
    ];
    expected.sort();
    link_dir(&temp.0.join("elsewhere"), &root.join("linked"));

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(temp.0.join("cache"));
    let summary = scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!((summary.total_files_found, summary.errors), (3, 0));
    assert_eq!(stored_paths(&db).await, expected);

    let again = scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!(again.skipped_unchanged, 3);
}

#[tokio::test]
async fn a_link_to_a_parent_folder_does_not_loop_or_repeat_tracks() {
    let temp = TempDir::new("walk_loop");
    let root = temp.0.join("library");
    let track = add_track(&root.join("album"), "1.opus");
    link_dir(&root, &root.join("album").join("back"));

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(temp.0.join("cache"));
    let summary = scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!(summary.total_files_found, 1);
    assert_eq!(stored_paths(&db).await, [track]);
}

#[tokio::test]
async fn a_path_longer_than_the_old_windows_limit_is_scanned() {
    let temp = TempDir::new("walk_long");
    let root = temp.0.join("library");
    let deep = (0..6).fold(root.clone(), |dir, n| {
        dir.join(format!("{n} {}", "long folder name ".repeat(3).trim_end()))
    });
    let track = add_track(&deep, "1.opus");
    assert!(track.len() > 300, "{}", track.len());

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(temp.0.join("cache"));
    let summary = scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!((summary.total_files_found, summary.errors), (1, 0));
    assert_eq!(stored_paths(&db).await, [track]);
}

#[cfg(unix)]
/// Scans `folder` as the app does, with `roots` as the library folders. Returns how many tracks
/// that removed.
async fn scan_folder(
    scanner: &LibraryScanner,
    db: &Database,
    folder: &Path,
    roots: &[PathBuf],
) -> usize {
    let (paths, options) = ([folder.to_path_buf()], ScanOptions::default());
    scan_into_library(scanner, db, roots, &paths, options, None, |_| {})
        .await
        .unwrap()
        .refresh
        .missing_removed
}

#[cfg(unix)]
#[tokio::test]
async fn an_unreadable_folder_keeps_its_tracks() {
    use std::os::unix::fs::PermissionsExt;

    let temp = TempDir::new("walk_denied");
    let root = temp.0.join("library");
    let locked = root.join("locked");
    add_track(&root, "1.opus");
    add_track(&locked, "2.opus");
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(temp.0.join("cache"));
    scanner.scan_paths(&[&root], &db).await.unwrap();

    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    // Root ignores permissions, so there is nothing to test then.
    let is_enforced = std::fs::read_dir(&locked).is_err();
    let roots = [root.clone()];
    let removed = scan_folder(&scanner, &db, &root, &roots).await;
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
    if is_enforced {
        assert_eq!(removed, 0);
        assert_eq!(stored_paths(&db).await.len(), 2);
    }
}

#[tokio::test]
async fn a_downloads_staging_folder_is_not_scanned() {
    let temp = TempDir::new("walk_staging");
    let root = temp.0.join("library");
    let kept = add_track(&root, "kept.opus");
    let staging = root.join(".auralune-download-0123456789abcdef-ytdlp-1");
    add_track(&staging.join("1/id"), "unfinished.opus");

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(temp.0.join("cache"));
    scanner.scan_paths(&[&root], &db).await.unwrap();

    assert_eq!(stored_paths(&db).await, [kept]);
}
