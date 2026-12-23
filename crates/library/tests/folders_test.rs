//! Quick "check for changes" and library folder removal.

use library::{
    LibraryScanner, RefreshMode, RefreshPhase, RefreshSummary, SETTING_LIBRARY_MOUNT_POINTS,
    refresh_library, remove_folder,
};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use storage::Database;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_folders_{}_{}_{}",
        name,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap())
}

/// Copies the Opus fixture to `dest` and tags it with a title.
fn tagged_copy(dest: &Path, title: &str) {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/test_sine_440hz.opus");
    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
    std::fs::copy(fixture, dest).unwrap();
    let mut tagged = Probe::open(dest).unwrap().read().unwrap();
    let tag = tagged
        .primary_tag_mut()
        .expect("Opus files always carry OpusTags");
    tag.set_title(title.to_string());
    tag.set_artist("Artist".to_string());
    tag.set_album("Album".to_string());
    tagged.save_to_path(dest, WriteOptions::default()).unwrap();
}

struct Lib {
    work: PathBuf,
    db: Database,
    scanner: LibraryScanner,
}

impl Lib {
    async fn new(name: &str) -> Self {
        let work = temp_dir(name);
        // A file database: `VACUUM INTO` backups of an in-memory one never reach the disk.
        let db = Database::open(work.join("library.db")).await.unwrap();
        let scanner = LibraryScanner::new(work.join("cache"));
        Self { work, db, scanner }
    }

    async fn check(&self, roots: &[PathBuf]) -> (RefreshSummary, Vec<RefreshPhase>) {
        let phases = Arc::new(Mutex::new(Vec::new()));
        let sink = phases.clone();
        let summary = refresh_library(
            &self.scanner,
            &self.db,
            roots,
            RefreshMode::Quick,
            Some(self.work.join(format!("backup-{}.db", rand_suffix()))),
            move |p| sink.lock().unwrap().push(p.phase),
        )
        .await
        .unwrap();
        let mut phases = phases.lock().unwrap().clone();
        phases.dedup();
        (summary, phases)
    }

    async fn paths(&self) -> Vec<String> {
        let mut paths: Vec<String> = self
            .db
            .list_tracks()
            .await
            .unwrap()
            .into_iter()
            .map(|t| t.path)
            .collect();
        paths.sort();
        paths
    }

    async fn id_of(&self, path: &Path) -> i64 {
        self.db
            .get_track_by_path(&path.display().to_string())
            .await
            .unwrap()
            .unwrap()
            .id
    }
}

impl Drop for Lib {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.work);
    }
}

fn rand_suffix() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
}

#[tokio::test]
async fn quick_check_adds_new_files_and_reads_nothing_when_unchanged() {
    let lib = Lib::new("add").await;
    let root = lib.work.join("Music");
    tagged_copy(&root.join("one.opus"), "One");

    let (first, _) = lib.check(std::slice::from_ref(&root)).await;
    assert_eq!(first.tags_reread, 1);
    assert_eq!(first.backup_path, None, "adding files destroys nothing");

    let (second, phases) = lib.check(std::slice::from_ref(&root)).await;
    assert!(!second.has_changes());
    assert!(!phases.contains(&RefreshPhase::GroupingAlbums));
    assert!(!phases.contains(&RefreshPhase::MergingDuplicates));
}

#[tokio::test]
async fn quick_check_removes_deleted_and_relinks_moved_files_after_a_backup() {
    let lib = Lib::new("move").await;
    let root = lib.work.join("Music");
    let gone = root.join("gone.opus");
    let old = root.join("old.opus");
    tagged_copy(&gone, "Gone");
    tagged_copy(&old, "Moved");
    lib.check(std::slice::from_ref(&root)).await;
    let playlist = lib.db.create_playlist("Mix").await.unwrap();
    lib.db
        .add_track_to_playlist(playlist, lib.id_of(&old).await)
        .await
        .unwrap();

    std::fs::remove_file(&gone).unwrap();
    let new = root.join("sub").join("new.opus");
    std::fs::create_dir_all(new.parent().unwrap()).unwrap();
    std::fs::rename(&old, &new).unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;

    assert_eq!((summary.relinked, summary.missing_removed), (1, 1));
    let backup = summary.backup_path.expect("a backup before removing rows");
    assert!(backup.exists(), "{}", backup.display());
    assert_eq!(lib.paths().await, vec![new.display().to_string()]);
    assert_eq!(lib.db.get_playlist_tracks(playlist).await.unwrap().len(), 1);
}

#[tokio::test]
async fn quick_check_keeps_the_tracks_of_an_empty_mount_point() {
    let lib = Lib::new("mount").await;
    let root = lib.work.join("drive");
    tagged_copy(&root.join("one.opus"), "One");
    lib.check(std::slice::from_ref(&root)).await;

    std::fs::remove_file(root.join("one.opus")).unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
    assert_eq!(lib.paths().await.len(), 1);
}

#[tokio::test]
async fn quick_check_does_not_import_neighbours_of_single_added_files() {
    let lib = Lib::new("neighbour").await;
    let root = lib.work.join("Music");
    let single = lib.work.join("Downloads").join("single.opus");
    tagged_copy(&root.join("one.opus"), "One");
    tagged_copy(&single, "Single");
    lib.scanner
        .scan_paths(std::slice::from_ref(&single), &lib.db)
        .await
        .unwrap();
    tagged_copy(&lib.work.join("Downloads").join("other.opus"), "Other");

    lib.check(std::slice::from_ref(&root)).await;

    assert_eq!(lib.paths().await.len(), 2);
}

#[tokio::test]
async fn removing_a_folder_forgets_only_its_tracks_and_leaves_the_files() {
    let lib = Lib::new("remove").await;
    let music = lib.work.join("Music");
    let sibling = lib.work.join("Music2");
    tagged_copy(&music.join("a").join("one.opus"), "One");
    tagged_copy(&sibling.join("two.opus"), "Two");
    lib.check(&[music.clone(), sibling.clone()]).await;

    let removed = remove_folder(&lib.db, &music).await.unwrap();

    assert_eq!(removed, 1);
    assert_eq!(
        lib.paths().await,
        vec![sibling.join("two.opus").display().to_string()]
    );
    assert!(music.join("a").join("one.opus").exists());
}

#[tokio::test]
async fn removing_a_folder_keeps_a_track_that_has_a_copy_elsewhere() {
    let lib = Lib::new("alias").await;
    let music = lib.work.join("Music");
    let backup = lib.work.join("Backup");
    let kept = music.join("song.opus");
    let copy = backup.join("song.opus");
    tagged_copy(&kept, "Song");
    tagged_copy(&copy, "Song");
    lib.check(&[music.clone(), backup.clone()]).await;
    let (keeper, other) = (lib.id_of(&kept).await, lib.id_of(&copy).await);
    lib.db
        .merge_tracks(keeper, &[other], &[copy.display().to_string()])
        .await
        .unwrap();

    let removed = remove_folder(&lib.db, &music).await.unwrap();

    assert_eq!(removed, 0);
    assert_eq!(lib.paths().await, vec![copy.display().to_string()]);
    assert_eq!(lib.id_of(&copy).await, keeper);
}

#[tokio::test]
async fn plain_scan_keeps_the_tracks_of_an_empty_mount_point() {
    let lib = Lib::new("plain_mount").await;
    let root = lib.work.join("drive");
    tagged_copy(&root.join("one.opus"), "One");
    lib.scanner.scan_directory(&root, &lib.db).await.unwrap();

    std::fs::remove_file(root.join("one.opus")).unwrap();
    let summary = lib
        .scanner
        .scan_paths(std::slice::from_ref(&root), &lib.db)
        .await
        .unwrap();

    assert_eq!(summary.removed_stale, 0);
    assert_eq!(lib.paths().await.len(), 1);
}

#[tokio::test]
async fn a_drive_that_left_a_folder_inside_the_library_keeps_its_tracks() {
    let lib = Lib::new("nested_mount").await;
    let root = lib.work.join("Music");
    let drive = root.join("usb");
    tagged_copy(&root.join("local.opus"), "Local");
    tagged_copy(&drive.join("Album").join("remote.opus"), "Remote");
    lib.check(std::slice::from_ref(&root)).await;
    // What an earlier check records while the drive is mounted.
    lib.db
        .set_app_setting(
            SETTING_LIBRARY_MOUNT_POINTS,
            &serde_json::to_string(&[drive.display().to_string()]).unwrap(),
        )
        .await
        .unwrap();

    // Unmounted: the mount point stays behind, empty.
    std::fs::remove_dir_all(drive.join("Album")).unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;
    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));

    let scanned = lib.scanner.scan_directory(&root, &lib.db).await.unwrap();
    assert_eq!(scanned.removed_stale, 0);
    assert_eq!(lib.paths().await.len(), 2);
}

#[tokio::test]
async fn a_deleted_album_is_removed_even_if_it_leaves_an_empty_folder() {
    let lib = Lib::new("emptied").await;
    let root = lib.work.join("Music");
    tagged_copy(&root.join("keep.opus"), "Keep");
    tagged_copy(
        &root.join("Artist").join("Only Album").join("gone.opus"),
        "Gone",
    );
    lib.check(std::slice::from_ref(&root)).await;

    std::fs::remove_dir_all(root.join("Artist").join("Only Album")).unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;

    assert_eq!(summary.missing_removed, 1);
    assert_eq!(lib.paths().await.len(), 1);
}

#[tokio::test]
async fn a_mount_point_holding_only_a_dot_file_keeps_its_tracks() {
    let lib = Lib::new("marker").await;
    let root = lib.work.join("drive");
    tagged_copy(&root.join("one.opus"), "One");
    lib.check(std::slice::from_ref(&root)).await;

    std::fs::remove_file(root.join("one.opus")).unwrap();
    std::fs::write(root.join(".not-mounted"), "").unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
}
