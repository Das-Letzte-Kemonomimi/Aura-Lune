use library::{
    LibraryScanner, RefreshMode, RefreshPhase, RefreshSummary, SETTING_LIBRARY_MOUNT_POINTS,
    SETTING_LIBRARY_SCAN_ROOTS, ScanOptions, refresh_library, scan_into_library,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use storage::Database;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_refresh_{}_{}_{}",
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

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join(name)
}

/// Copies the Opus fixture to `dest` and tags it with a title, artist and album.
fn tagged_copy(dest: &Path, title: &str, artist: &str, album: &str) {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
    std::fs::copy(fixture("test_sine_440hz.opus"), dest).unwrap();
    let mut tagged = Probe::open(dest).unwrap().read().unwrap();
    let tag = tagged
        .primary_tag_mut()
        .expect("Opus files always carry OpusTags");
    tag.set_title(title.to_string());
    tag.set_artist(artist.to_string());
    tag.set_album(album.to_string());
    tagged.save_to_path(dest, WriteOptions::default()).unwrap();
}

fn path_str(p: &Path) -> String {
    p.display().to_string()
}

async fn refresh(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    backup: Option<PathBuf>,
) -> (RefreshSummary, Vec<RefreshPhase>) {
    let phases = Arc::new(Mutex::new(Vec::new()));
    let sink = phases.clone();
    let summary = refresh_library(
        scanner,
        db,
        roots,
        RefreshMode::Full,
        backup,
        None,
        move |p| {
            let mut seen = sink.lock().unwrap();
            if seen.last() != Some(&p.phase) {
                seen.push(p.phase);
            }
        },
    )
    .await
    .unwrap();
    let phases = phases.lock().unwrap().clone();
    (summary, phases)
}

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

async fn set_play_count(db: &Database, track_id: i64, plays: i64) {
    sqlx::query("UPDATE tracks SET play_count = ?1 WHERE id = ?2;")
        .bind(plays)
        .bind(track_id)
        .execute(db.pool())
        .await
        .unwrap();
}

#[tokio::test]
async fn moved_file_is_relinked_and_keeps_its_plays_and_playlists() {
    let lib = temp_dir("relink");
    let cache = temp_dir("relink_cache");
    let old = lib.join("Old Folder").join("song.opus");
    tagged_copy(&old, "Snowly star", "TENMON", "espressivo");
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    let track = db
        .get_track_by_path(&path_str(&old))
        .await
        .unwrap()
        .unwrap();
    set_play_count(&db, track.id, 5).await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    db.add_track_to_playlist(playlist, track.id).await.unwrap();

    let new = lib.join("New Folder").join("song.opus");
    std::fs::create_dir_all(new.parent().unwrap()).unwrap();
    std::fs::rename(&old, &new).unwrap();
    let (summary, phases) = refresh(&scanner, &db, std::slice::from_ref(&lib), None).await;

    assert_eq!((summary.relinked, summary.missing_removed), (1, 0));
    let tracks = db.list_tracks().await.unwrap();
    assert_eq!(tracks.len(), 1);
    assert_eq!(tracks[0].path, path_str(&new));
    assert_eq!(tracks[0].play_count, Some(5));
    let in_playlist = db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(in_playlist.len(), 1);
    assert_eq!(
        phases,
        vec![
            RefreshPhase::Preparing,
            RefreshPhase::CheckingFiles,
            RefreshPhase::ReadingTags,
            RefreshPhase::Relinking,
            RefreshPhase::MergingDuplicates,
            RefreshPhase::GroupingAlbums,
            RefreshPhase::Finishing,
        ]
    );
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn deleted_file_without_a_copy_is_removed() {
    let lib = temp_dir("deleted");
    let cache = temp_dir("deleted_cache");
    let gone = lib.join("Album").join("gone.opus");
    tagged_copy(&gone, "Gone", "Someone", "Album");
    tagged_copy(
        &lib.join("Album").join("kept.opus"),
        "Kept",
        "Someone",
        "Album",
    );
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib], &db).await.unwrap();

    std::fs::remove_file(&gone).unwrap();
    let (summary, _) = refresh(&scanner, &db, std::slice::from_ref(&lib), None).await;

    assert_eq!((summary.missing_removed, summary.relinked), (1, 0));
    assert_eq!(db.count_tracks().await.unwrap(), 1);
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn identical_copy_is_merged_aliased_and_not_readded_by_a_later_scan() {
    let work = temp_dir("dupes");
    let lib = work.join("lib");
    let cache = work.join("cache");
    let first = lib.join("Rip A").join("song.opus");
    let second = lib.join("Rip B").join("song.opus");
    tagged_copy(&first, "Song", "Artist", "Album");
    tagged_copy(&second, "Song", "Artist", "Album");
    let db = Database::open(work.join("library.db")).await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    assert_eq!(db.count_tracks().await.unwrap(), 2);

    let backup = work.join("backup.db");
    let (summary, _) = refresh(
        &scanner,
        &db,
        std::slice::from_ref(&lib),
        Some(backup.clone()),
    )
    .await;

    assert_eq!(summary.duplicates_merged, 1);
    assert_eq!(summary.backup_path.as_deref(), Some(backup.as_path()));
    assert!(std::fs::metadata(&backup).unwrap().len() > 0);
    assert_eq!(db.count_tracks().await.unwrap(), 1);
    let aliases = db.list_track_aliases().await.unwrap();
    assert_eq!(aliases.len(), 1);

    let rescan = scanner.scan_paths(&[&lib], &db).await.unwrap();
    assert_eq!(rescan.new_or_updated_tracks, 0);
    assert_eq!(db.count_tracks().await.unwrap(), 1);

    // The kept file vanishes: the next scan switches the track to its merged copy.
    let kept = db.list_tracks().await.unwrap().remove(0);
    std::fs::remove_file(&kept.path).unwrap();
    let roots = [lib.clone()];
    assert_eq!(scan_folder(&scanner, &db, &lib, &roots).await, 0);
    let tracks = db.list_tracks().await.unwrap();
    assert_eq!(tracks.len(), 1);
    assert_eq!(tracks[0].id, kept.id);
    assert_eq!(tracks[0].path, aliases[0].0);
    assert!(db.list_track_aliases().await.unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&work);
}

/// A track in one library folder whose merged copy is in another, and an unrelated song.
struct CopyElsewhere {
    work: PathBuf,
    music: PathBuf,
    /// Holds `archive`, and stays when that is unplugged.
    drives: PathBuf,
    archive: PathBuf,
    kept: PathBuf,
    copy: PathBuf,
    db: Database,
    scanner: LibraryScanner,
    track_id: i64,
}

impl CopyElsewhere {
    async fn new(name: &str) -> Self {
        let work = temp_dir(name);
        let (music, drives) = (work.join("Music"), work.join("Drives"));
        let archive = drives.join("Archive");
        let (kept, copy) = (music.join("song.opus"), archive.join("song.opus"));
        tagged_copy(&kept, "Song", "Artist", "Album");
        tagged_copy(&copy, "Song", "Artist", "Album");
        // An empty folder would look like an unplugged drive.
        tagged_copy(&music.join("other.opus"), "Other", "Artist", "Album");
        std::fs::write(archive.join("notes.txt"), "notes").unwrap();
        std::fs::create_dir(drives.join("Backup")).unwrap();
        let db = Database::new_in_memory().await.unwrap();
        let scanner = LibraryScanner::new(work.join("cache"));
        scanner.scan_paths(&[&music, &archive], &db).await.unwrap();
        let track_id = id_at(&db, &kept).await.unwrap();
        let merged = id_at(&db, &copy).await.unwrap();
        db.merge_tracks(track_id, &[merged], &[path_str(&copy)])
            .await
            .unwrap();
        store_paths(&db, SETTING_LIBRARY_SCAN_ROOTS, &[&music, &archive]).await;
        Self {
            work,
            music,
            drives,
            archive,
            kept,
            copy,
            db,
            scanner,
            track_id,
        }
    }

    /// Scans only the folder of the track's own file. Returns how many tracks that removed.
    async fn scan_music(&self) -> usize {
        let roots = self.db.get_app_setting(SETTING_LIBRARY_SCAN_ROOTS).await;
        let roots: Vec<PathBuf> = serde_json::from_str(&roots.unwrap().unwrap()).unwrap();
        scan_folder(&self.scanner, &self.db, &self.music, &roots).await
    }
}

impl Drop for CopyElsewhere {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.work);
    }
}

async fn store_paths(db: &Database, key: &str, paths: &[&Path]) {
    let json = serde_json::to_string(paths).unwrap();
    db.set_app_setting(key, &json).await.unwrap();
}

async fn id_at(db: &Database, path: &Path) -> Option<i64> {
    let track = db.get_track_by_path(&path_str(path)).await.unwrap();
    track.map(|track| track.id)
}

#[tokio::test]
async fn a_scan_moves_a_track_to_its_copy_in_another_folder() {
    let lib = CopyElsewhere::new("copy_elsewhere").await;

    std::fs::remove_file(&lib.kept).unwrap();
    assert_eq!(lib.scan_music().await, 0);
    assert_eq!(id_at(&lib.db, &lib.copy).await, Some(lib.track_id));
    assert_eq!(lib.db.count_tracks().await.unwrap(), 2);
    assert!(lib.db.list_track_aliases().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_scan_removes_a_track_whose_copy_is_gone_too() {
    let lib = CopyElsewhere::new("both_gone").await;

    std::fs::remove_file(&lib.kept).unwrap();
    std::fs::remove_file(&lib.copy).unwrap();
    assert_eq!(lib.scan_music().await, 1);
    assert_eq!(lib.db.count_tracks().await.unwrap(), 1);
}

#[tokio::test]
async fn a_scan_keeps_a_track_whose_copy_is_on_an_unplugged_drive() {
    let lib = CopyElsewhere::new("copy_unplugged").await;
    let unplugged = lib.work.join("unplugged");

    std::fs::remove_file(&lib.kept).unwrap();
    std::fs::rename(&lib.archive, &unplugged).unwrap();
    assert_eq!(lib.scan_music().await, 0);
    assert_eq!(id_at(&lib.db, &lib.kept).await, Some(lib.track_id));

    // The drive is back: its copy takes over the plays and playlists.
    std::fs::rename(&unplugged, &lib.archive).unwrap();
    assert_eq!(lib.scan_music().await, 0);
    assert_eq!(id_at(&lib.db, &lib.copy).await, Some(lib.track_id));
    assert_eq!(lib.db.count_tracks().await.unwrap(), 2);
}

#[tokio::test]
async fn a_scan_keeps_a_track_whose_copy_was_on_a_drive_in_another_folder() {
    let lib = CopyElsewhere::new("copy_nested_drive").await;
    store_paths(
        &lib.db,
        SETTING_LIBRARY_SCAN_ROOTS,
        &[&lib.music, &lib.drives],
    )
    .await;
    // What an earlier check records while the drive is mounted.
    store_paths(&lib.db, SETTING_LIBRARY_MOUNT_POINTS, &[&lib.archive]).await;

    std::fs::remove_file(&lib.kept).unwrap();
    // Unmounted: the mount point stays behind, empty.
    std::fs::remove_dir_all(&lib.archive).unwrap();
    std::fs::create_dir(&lib.archive).unwrap();

    assert_eq!(lib.scan_music().await, 0);
    assert_eq!(id_at(&lib.db, &lib.kept).await, Some(lib.track_id));
}

#[tokio::test]
async fn a_full_refresh_keeps_a_track_whose_copy_is_on_an_unplugged_drive() {
    let lib = CopyElsewhere::new("refresh_copy_unplugged").await;

    std::fs::remove_file(&lib.kept).unwrap();
    std::fs::rename(&lib.archive, lib.work.join("unplugged")).unwrap();
    let roots = [lib.music.clone(), lib.archive.clone()];
    let (summary, _) = refresh(&lib.scanner, &lib.db, &roots, None).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
    assert_eq!(id_at(&lib.db, &lib.kept).await, Some(lib.track_id));
}

#[tokio::test]
async fn a_full_refresh_keeps_a_track_whose_copy_goes_away_while_it_checks() {
    let lib = CopyElsewhere::new("refresh_copy_pulled").await;
    let roots = [lib.music.clone(), lib.archive.clone()];

    // The copy cannot be found on a drive that is still there; right after that check the whole
    // drive is gone, so nobody knows whether the copy is.
    std::fs::remove_file(&lib.kept).unwrap();
    std::fs::remove_file(&lib.copy).unwrap();
    let (from, to) = (lib.archive.clone(), lib.work.join("unplugged"));
    let summary = refresh_library(
        &lib.scanner,
        &lib.db,
        &roots,
        RefreshMode::Full,
        None,
        None,
        move |p| {
            if p.phase == RefreshPhase::CheckingFiles && p.processed == p.total {
                std::fs::rename(&from, &to).unwrap();
            }
        },
    )
    .await
    .unwrap();

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
    assert_eq!(id_at(&lib.db, &lib.kept).await, Some(lib.track_id));
}

#[tokio::test]
async fn track_on_an_unmounted_drive_is_kept() {
    let work = temp_dir("unmounted");
    let drive = work.join("drive");
    let cache = work.join("cache");
    tagged_copy(
        &drive.join("Album").join("song.opus"),
        "Song",
        "Artist",
        "Album",
    );
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&drive], &db).await.unwrap();

    std::fs::rename(&drive, work.join("drive-unplugged")).unwrap();
    let (summary, _) = refresh(&scanner, &db, std::slice::from_ref(&drive), None).await;

    assert_eq!(summary.unavailable_kept, 1);
    assert_eq!((summary.missing_removed, summary.relinked), (0, 0));
    assert_eq!(db.count_tracks().await.unwrap(), 1);
    let _ = std::fs::remove_dir_all(&work);
}

#[tokio::test]
async fn refresh_rereads_tags_of_unchanged_files() {
    let lib = temp_dir("force");
    let cache = temp_dir("force_cache");
    let song = lib.join("Album").join("song.opus");
    tagged_copy(&song, "Real Title", "Artist", "Album");
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    sqlx::query("UPDATE tracks SET title = 'Stale Title';")
        .execute(db.pool())
        .await
        .unwrap();

    let plain = scanner.scan_paths(&[&lib], &db).await.unwrap();
    assert_eq!(plain.new_or_updated_tracks, 0);
    let (summary, _) = refresh(&scanner, &db, std::slice::from_ref(&lib), None).await;

    assert_eq!(summary.tags_reread, 1);
    let track = db
        .get_track_by_path(&path_str(&song))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(track.title, "Real Title");
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&cache);
}

/// Full refresh on a **copy** of a real database (audio files are only read):
/// `AURALUNE_TEST_DB=/path/to/copy.db AURALUNE_TEST_ROOT=~/Music AURALUNE_TEST_CACHE=/tmp/x \
///  cargo test -p library --test refresh_test real_db_refresh_smoke -- --ignored --nocapture`
#[tokio::test]
#[ignore = "needs AURALUNE_TEST_DB (a database copy), AURALUNE_TEST_ROOT and AURALUNE_TEST_CACHE"]
async fn real_db_refresh_smoke() {
    let (Ok(db_path), Ok(root), Ok(cache)) = (
        std::env::var("AURALUNE_TEST_DB"),
        std::env::var("AURALUNE_TEST_ROOT"),
        std::env::var("AURALUNE_TEST_CACHE"),
    ) else {
        eprintln!("AURALUNE_TEST_DB / AURALUNE_TEST_ROOT / AURALUNE_TEST_CACHE not set; skipping");
        return;
    };
    assert!(
        !db_path.contains("com.auralune.player/auralune_library.db"),
        "refusing to touch the live library database; pass a copy"
    );
    let db = Database::open(&db_path).await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    let started = std::time::Instant::now();
    let (summary, phases) = refresh(&scanner, &db, &[PathBuf::from(root)], None).await;
    println!("refresh took {:?}, phases {phases:?}", started.elapsed());
    println!("{summary:#?}");
    println!(
        "tracks: {}, albums: {}",
        db.count_tracks().await.unwrap(),
        db.count_albums().await.unwrap()
    );
    let rows: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT a.title, a.album_artist, COUNT(t.id) FROM albums a JOIN tracks t ON t.album_id = a.id
         WHERE a.title LIKE 'ef - %' GROUP BY a.id ORDER BY a.title;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    for (title, artist, n) in &rows {
        println!("album: {title} | {artist} | {n} tracks");
    }
    let felice: Vec<_> = rows.iter().filter(|r| r.0.contains("-felice-")).collect();
    assert_eq!(felice.len(), 1, "{felice:?}");
    assert_eq!(felice[0].1, "TENMON & Eiichiro Yanagi");
}

#[cfg(unix)]
#[tokio::test]
async fn track_in_an_unreadable_folder_is_kept() {
    use std::os::unix::fs::PermissionsExt;
    let lib = temp_dir("unreadable");
    let cache = temp_dir("unreadable_cache");
    let locked = lib.join("Locked");
    tagged_copy(&locked.join("song.opus"), "Song", "Artist", "Album");
    tagged_copy(
        &lib.join("Open").join("other.opus"),
        "Other",
        "Artist",
        "Album",
    );
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    let set_mode = |mode| {
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(mode)).unwrap();
    };

    set_mode(0o000);
    // Root ignores permissions, so there is nothing to check then.
    let enforced = std::fs::read_dir(&locked).is_err();
    let (summary, _) = refresh(&scanner, &db, std::slice::from_ref(&lib), None).await;
    set_mode(0o755);

    if enforced {
        assert_eq!((summary.missing_removed, summary.unavailable_kept), (0, 1));
        assert_eq!(db.count_tracks().await.unwrap(), 2);
    }
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&cache);
}

/// Runs a full refresh and calls `change` once, after the files were checked and before
/// anything is deleted.
async fn refresh_with_change(
    scanner: &LibraryScanner,
    db: &Database,
    root: &Path,
    change: impl FnOnce() + Send + 'static,
) -> RefreshSummary {
    let change = Mutex::new(Some(change));
    let roots = [root.to_path_buf()];
    refresh_library(
        scanner,
        db,
        &roots,
        RefreshMode::Full,
        None,
        None,
        move |p| {
            if p.phase == RefreshPhase::ReadingTags
                && let Some(change) = change.lock().unwrap().take()
            {
                change();
            }
        },
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn drive_that_goes_away_during_a_refresh_keeps_its_tracks() {
    let work = temp_dir("pulled");
    let drive = work.join("drive");
    let song = drive.join("Album").join("song.opus");
    tagged_copy(&song, "Song", "Artist", "Album");
    tagged_copy(
        &drive.join("Album").join("other.opus"),
        "Other",
        "Artist",
        "Album",
    );
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(work.join("cache"));
    scanner.scan_paths(&[&drive], &db).await.unwrap();

    // The first file is already unreadable when it is checked; then the whole drive is gone.
    std::fs::remove_file(&song).unwrap();
    let (from, to) = (drive.clone(), work.join("drive-unplugged"));
    let summary = refresh_with_change(&scanner, &db, &drive, move || {
        std::fs::rename(from, to).unwrap();
    })
    .await;

    assert_eq!((summary.missing_removed, summary.unavailable_kept), (0, 1));
    assert_eq!(db.count_tracks().await.unwrap(), 2);
    let _ = std::fs::remove_dir_all(&work);
}

#[tokio::test]
async fn file_that_is_back_before_the_cleanup_is_kept() {
    let work = temp_dir("returned");
    let lib = work.join("lib");
    let song = lib.join("Album").join("song.opus");
    tagged_copy(&song, "Song", "Artist", "Album");
    tagged_copy(
        &lib.join("Album").join("other.opus"),
        "Other",
        "Artist",
        "Album",
    );
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(work.join("cache"));
    scanner.scan_paths(&[&lib], &db).await.unwrap();

    let aside = work.join("aside.opus");
    std::fs::rename(&song, &aside).unwrap();
    let back = song.clone();
    let summary = refresh_with_change(&scanner, &db, &lib, move || {
        std::fs::rename(aside, back).unwrap();
    })
    .await;

    assert_eq!(summary.missing_removed, 0);
    assert_eq!(db.count_tracks().await.unwrap(), 2);
    let _ = std::fs::remove_dir_all(&work);
}

#[tokio::test]
async fn a_full_refresh_finds_a_file_that_lands_after_its_folder_was_walked() {
    let work = temp_dir("lands_late");
    let lib = work.join("lib");
    let old = lib.join("Unsorted").join("song.opus");
    let new = lib.join("Artist").join("1.opus");
    tagged_copy(&old, "Song", "Artist", "Album");
    tagged_copy(&lib.join("Artist/other.opus"), "Other", "Artist", "Album");
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(work.join("cache"));
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    let track_id = id_at(&db, &old).await.unwrap();
    set_play_count(&db, track_id, 5).await;

    // On its way from one folder to the other while the refresh walks and reads them.
    let on_its_way = work.join("song.opus");
    std::fs::rename(&old, &on_its_way).unwrap();
    let landing = Mutex::new(Some((on_its_way, new.clone())));
    let roots = [lib.clone()];
    let summary = refresh_library(
        &scanner,
        &db,
        &roots,
        RefreshMode::Full,
        None,
        None,
        move |p| {
            // The last report of the first walk: every file it found has been read.
            if p.phase == RefreshPhase::ReadingTags
                && p.total > 0
                && p.processed == p.total
                && let Some((from, to)) = landing.lock().unwrap().take()
            {
                std::fs::rename(from, to).unwrap();
            }
        },
    )
    .await
    .unwrap();

    assert_eq!((summary.relinked, summary.missing_removed), (1, 0));
    let tracks = db.list_tracks().await.unwrap();
    assert_eq!(tracks.len(), 2);
    let moved = tracks.iter().find(|t| t.path == path_str(&new)).unwrap();
    assert_eq!(moved.play_count, Some(5));
    let _ = std::fs::remove_dir_all(&work);
}

#[tokio::test]
async fn song_outside_the_folders_is_reread_without_its_neighbours() {
    let work = temp_dir("loose");
    let lib = work.join("lib");
    let desktop = work.join("desktop");
    let loose = desktop.join("loose.opus");
    tagged_copy(&lib.join("song.opus"), "Song", "Artist", "Album");
    tagged_copy(&loose, "Real Title", "Artist", "Other");
    tagged_copy(&desktop.join("game/sound.opus"), "Sound", "Game", "Game");
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(work.join("cache"));
    scanner.scan_paths(&[&lib], &db).await.unwrap();
    scanner.scan_paths(&[&loose], &db).await.unwrap();
    sqlx::query("UPDATE tracks SET title = 'Stale Title';")
        .execute(db.pool())
        .await
        .unwrap();

    let (summary, _) = refresh(&scanner, &db, std::slice::from_ref(&lib), None).await;

    assert_eq!(summary.tags_reread, 2);
    let mut titles: Vec<String> = db
        .list_tracks()
        .await
        .unwrap()
        .into_iter()
        .map(|track| track.title)
        .collect();
    titles.sort();
    assert_eq!(titles, ["Real Title", "Song"]);
    let _ = std::fs::remove_dir_all(&work);
}

#[tokio::test]
async fn a_stopped_refresh_still_groups_what_it_has_read() {
    let lib = temp_dir("stopped");
    let cache = temp_dir("stopped_cache");
    for (file, artist) in [("1.opus", "Ann"), ("2.opus", "Bob"), ("3.opus", "Cid")] {
        tagged_copy(&lib.join("Mix").join(file), file, artist, "Mix");
    }
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    let stop = Arc::new(AtomicBool::new(false));

    let stopper = stop.clone();
    let summary = refresh_library(
        &scanner,
        &db,
        std::slice::from_ref(&lib),
        RefreshMode::Full,
        None,
        Some(stop),
        move |p| {
            if p.phase == RefreshPhase::ReadingTags && p.total > 0 && p.processed == p.total {
                stopper.store(true, Ordering::Release);
            }
        },
    )
    .await
    .unwrap();

    assert!(summary.cancelled && summary.has_changes(), "{summary:?}");
    let albums: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM albums;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(albums, 1, "one compilation, not one album per artist");
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&cache);
}
