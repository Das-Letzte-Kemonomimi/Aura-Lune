//! A scan the user asked for: renamed and moved songs keep what belongs to them.

use library::{
    LibraryError, LibraryScan, LibraryScanner, RefreshPhase, RefreshProgress,
    SETTING_LIBRARY_MOUNT_POINTS, ScanOptions, scan_into_library,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use storage::{Database, TrackRecord};

const OPUS: &str = "test_sine_440hz.opus";

/// Copies `fixture` to `dest` and tags it.
fn song(fixture: &str, dest: &Path, title: &str, track_no: u32) {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join(fixture);
    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
    std::fs::copy(fixture, dest).unwrap();
    let mut tagged = Probe::open(dest).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().expect("the fixtures are tagged");
    tag.set_title(title.to_string());
    tag.set_artist("Artist".to_string());
    tag.set_album("Album".to_string());
    tag.set_track(track_no);
    tagged.save_to_path(dest, WriteOptions::default()).unwrap();
}

fn rename(from: &Path, to: &Path) {
    std::fs::create_dir_all(to.parent().unwrap()).unwrap();
    std::fs::rename(from, to).unwrap();
}

/// Two library folders, each with a song that stays: an empty folder looks like an unplugged
/// drive.
struct Lib {
    work: PathBuf,
    music: PathBuf,
    archive: PathBuf,
    db: Database,
    scanner: LibraryScanner,
}

impl Lib {
    async fn new(name: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let work = std::env::temp_dir().join(format!(
            "auralune_scan_{name}_{}_{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&work).unwrap();
        let work = domain::paths::strip_verbatim_prefix(work.canonicalize().unwrap());
        let (music, archive) = (work.join("Music"), work.join("Archive"));
        song(OPUS, &music.join("stays.opus"), "Stays", 1);
        song(OPUS, &archive.join("stays too.opus"), "Stays too", 1);
        // A file database: `VACUUM INTO` backups of an in-memory one never reach the disk.
        let db = Database::open(work.join("library.db")).await.unwrap();
        let scanner = LibraryScanner::new(work.join("cache"));
        Self {
            work,
            music,
            archive,
            db,
            scanner,
        }
    }

    fn backup(&self) -> PathBuf {
        self.work.join("backup.db")
    }

    async fn scan(&self, paths: &[&Path]) -> LibraryScan {
        self.try_scan(paths, ScanOptions::default(), |_| {})
            .await
            .unwrap()
    }

    async fn try_scan(
        &self,
        paths: &[&Path],
        options: ScanOptions,
        progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
    ) -> Result<LibraryScan, LibraryError> {
        let paths: Vec<PathBuf> = paths.iter().map(|path| path.to_path_buf()).collect();
        scan_into_library(
            &self.scanner,
            &self.db,
            &[self.music.clone(), self.archive.clone()],
            &paths,
            options,
            Some(self.backup()),
            progress,
        )
        .await
    }

    async fn scan_all(&self) {
        self.scan(&[&self.music, &self.archive]).await;
        assert!(!self.backup().exists());
    }

    async fn track(&self, path: &Path) -> Option<TrackRecord> {
        let path = path.display().to_string();
        self.db.get_track_by_path(&path).await.unwrap()
    }

    /// Gives the song at `path` plays, a rating and a playlist of its own.
    async fn listen_to(&self, path: &Path, plays: i64) -> History {
        let id = self.track(path).await.unwrap().id;
        sqlx::query("UPDATE tracks SET play_count = ?1 WHERE id = ?2;")
            .bind(plays)
            .bind(id)
            .execute(self.db.pool())
            .await
            .unwrap();
        self.db.set_track_rating(id, 4).await.unwrap();
        let name = format!("Mix {id}");
        let playlist = self.db.create_playlist(&name).await.unwrap();
        self.db.add_track_to_playlist(playlist, id).await.unwrap();
        History { plays, playlist }
    }

    async fn assert_history_is_at(&self, history: &History, path: &Path) {
        let tracks = self.db.get_playlist_tracks(history.playlist).await.unwrap();
        let paths: Vec<&str> = tracks.iter().map(|track| track.path.as_str()).collect();
        assert_eq!(paths, [path.display().to_string()]);
        assert_eq!(tracks[0].play_count, Some(history.plays));
        assert_eq!(tracks[0].rating, Some(4));
    }

    /// Makes deleting a track fail, which merging it into another one does too.
    async fn fail_deletions(&self) {
        sqlx::query(
            "CREATE TRIGGER fail_deletions BEFORE DELETE ON tracks \
             BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;",
        )
        .execute(self.db.pool())
        .await
        .unwrap();
    }
}

impl Drop for Lib {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.work);
    }
}

struct History {
    plays: i64,
    playlist: i64,
}

/// New or updated, relinked, removed.
fn counts(scan: &LibraryScan) -> (usize, usize, usize) {
    (
        scan.new_or_updated(),
        scan.refresh.relinked,
        scan.refresh.missing_removed,
    )
}

#[tokio::test]
async fn a_renamed_song_keeps_its_history() {
    let lib = Lib::new("renamed").await;
    let (old, new) = (lib.music.join("old.opus"), lib.music.join("new.opus"));
    song(OPUS, &old, "Song", 2);
    lib.scan_all().await;
    let history = lib.listen_to(&old, 5).await;

    rename(&old, &new);
    let scan = lib.scan(&[&lib.music]).await;

    lib.assert_history_is_at(&history, &new).await;
    assert_eq!(lib.db.count_tracks().await.unwrap(), 3);
    assert_eq!(counts(&scan), (0, 1, 0));
    assert!(lib.backup().exists());
}

#[tokio::test]
async fn a_song_moved_to_another_library_folder_keeps_its_history() {
    for scans_old_folder in [true, false] {
        let lib = Lib::new("moved").await;
        let old = lib.music.join("Unsorted").join("song.opus");
        let new = lib.archive.join("Artist").join("song.opus");
        song(OPUS, &old, "Song", 2);
        lib.scan_all().await;
        let history = lib.listen_to(&old, 5).await;

        rename(&old, &new);
        let scanned = if scans_old_folder {
            &lib.music
        } else {
            &lib.archive
        };
        let scan = lib.scan(&[scanned]).await;

        lib.assert_history_is_at(&history, &new).await;
        assert_eq!(lib.db.count_tracks().await.unwrap(), 3);
        assert_eq!(counts(&scan), (0, 1, 0));
    }
}

#[tokio::test]
async fn songs_of_one_name_renamed_at_once_keep_their_own_histories() {
    let lib = Lib::new("interludes").await;
    let renames = [(3, "c"), (7, "b"), (11, "a")].map(|(number, name)| {
        let old = lib.music.join(format!("{number:02} Interlude.opus"));
        song(OPUS, &old, "Interlude", number);
        (old, lib.music.join(format!("{name}.opus")))
    });
    lib.scan_all().await;
    let mut histories = Vec::new();
    for (plays, (old, _)) in (10..).zip(&renames) {
        histories.push(lib.listen_to(old, plays).await);
    }

    for (old, new) in &renames {
        rename(old, new);
    }
    let scan = lib.scan(&[&lib.music]).await;

    for (history, (_, new)) in histories.iter().zip(&renames) {
        lib.assert_history_is_at(history, new).await;
    }
    assert_eq!(counts(&scan), (0, 3, 0));
}

#[tokio::test]
async fn songs_alike_in_every_tag_renamed_at_once_stay_two_songs() {
    let lib = Lib::new("twins").await;
    let renames = ["1", "2"].map(|name| {
        let old = lib.music.join(format!("{name}.opus"));
        song(OPUS, &old, "Twin", 2);
        (old, lib.music.join(format!("renamed {name}.opus")))
    });
    lib.scan_all().await;
    for (plays, (old, _)) in (10..).zip(&renames) {
        lib.listen_to(old, plays).await;
    }

    for (old, new) in &renames {
        rename(old, new);
    }
    lib.scan(&[&lib.music]).await;

    let mut plays = Vec::new();
    for (_, new) in &renames {
        plays.push(lib.track(new).await.unwrap().play_count);
    }
    plays.sort();
    assert_eq!(plays, [Some(10), Some(11)]);
}

#[tokio::test]
async fn new_renamed_and_deleted_songs_are_counted_apart() {
    let lib = Lib::new("counts").await;
    let (old, new) = (lib.music.join("old.opus"), lib.music.join("new.opus"));
    let deleted = lib.music.join("deleted.opus");
    song(OPUS, &old, "Song", 2);
    song(OPUS, &deleted, "Deleted", 3);
    lib.scan_all().await;

    rename(&old, &new);
    std::fs::remove_file(&deleted).unwrap();
    song(OPUS, &lib.music.join("added.opus"), "Added", 4);
    let scan = lib.scan(&[&lib.music]).await;

    assert_eq!(counts(&scan), (1, 1, 1));
    assert_eq!(scan.scan.total_files_found, 3);
    assert_eq!(scan.scan.skipped_unchanged, 1);
    assert!(lib.track(&deleted).await.is_none());
    assert!(lib.backup().exists());
}

#[tokio::test]
async fn songs_on_an_unplugged_drive_are_kept() {
    let lib = Lib::new("unplugged").await;
    let drive = lib.music.join("Drive");
    let away = drive.join("away.opus");
    song(OPUS, &away, "Away", 2);
    lib.scan_all().await;
    let mounts = serde_json::to_string(&[&drive]).unwrap();
    lib.db
        .set_app_setting(SETTING_LIBRARY_MOUNT_POINTS, &mounts)
        .await
        .unwrap();

    // One drive inside the scanned folder leaves an empty mount point, another folder is gone.
    std::fs::rename(&drive, lib.work.join("drive")).unwrap();
    std::fs::create_dir(&drive).unwrap();
    std::fs::rename(&lib.archive, lib.work.join("archive")).unwrap();
    let idx = |m: &str, i: Vec<(String, i64, i64)>| for e in i { println!("PROBE {m} {e:?}") };
    let rows = |v: std::collections::HashMap<String, storage::TrackScanEntry>| v.into_iter().map(|(p, e)| (p, e.file_size, e.modified_time)).collect::<Vec<_>>();
    idx("before", rows(lib.db.track_scan_index().await.unwrap()));
    for e in walkdir::WalkDir::new(&lib.work).follow_links(true).into_iter().flatten().filter(|e| e.file_type().is_file()) {
        println!("PROBE disk {:?} listing={:?} file={:?}", e.path(), e.metadata().unwrap().modified(), std::fs::metadata(e.path()).unwrap().modified());
    }
    let scan = lib.scan(&[&lib.music]).await;
    idx("after", rows(lib.db.track_scan_index().await.unwrap()));
    println!("PROBE {scan:?}");

    assert_eq!(counts(&scan), (0, 0, 0));
    assert_eq!(lib.db.count_tracks().await.unwrap(), 3);
    assert!(!lib.backup().exists());

    std::fs::rename(&lib.music, lib.work.join("music")).unwrap();
    let scan = lib.scan(&[&lib.music]).await;

    assert_eq!(counts(&scan), (0, 0, 0));
    assert_eq!(lib.db.count_tracks().await.unwrap(), 3);
}

#[tokio::test]
async fn a_single_added_file_does_not_check_the_whole_library() {
    let lib = Lib::new("single_file").await;
    lib.scan_all().await;
    std::fs::remove_file(lib.music.join("stays.opus")).unwrap();
    song(OPUS, &lib.music.join("other.opus"), "Other", 3);
    let added = lib.work.join("Desktop").join("added.opus");
    song(OPUS, &added, "Added", 2);

    let scan = lib.scan(&[&added]).await;

    assert_eq!(counts(&scan), (1, 0, 0));
    assert_eq!(lib.db.count_tracks().await.unwrap(), 3);
}

#[tokio::test]
async fn cancelling_the_check_after_the_scan_removes_nothing() {
    let lib = Lib::new("cancelled").await;
    let gone = lib.music.join("gone.opus");
    song(OPUS, &gone, "Gone", 2);
    lib.scan_all().await;
    std::fs::remove_file(&gone).unwrap();

    let cancel = Arc::new(AtomicBool::new(false));
    let options = ScanOptions {
        cancel: Some(cancel.clone()),
        ..ScanOptions::default()
    };
    let scan = lib
        .try_scan(&[&lib.music], options, move |p| {
            if p.phase == RefreshPhase::CheckingFiles {
                cancel.store(true, Ordering::Release);
            }
        })
        .await
        .unwrap();

    assert!(scan.cancelled());
    assert!(!scan.scan.cancelled);
    assert!(lib.track(&gone).await.is_some());
}

#[tokio::test]
async fn a_file_that_lands_during_the_scan_keeps_its_history() {
    let lib = Lib::new("lands_late").await;
    let (old, new) = (lib.music.join("old.opus"), lib.music.join("new.opus"));
    song(OPUS, &old, "Song", 2);
    lib.scan_all().await;
    let history = lib.listen_to(&old, 5).await;

    let on_its_way = lib.work.join("song.opus");
    rename(&old, &on_its_way);
    let landing = Mutex::new(Some((on_its_way, new.clone())));
    let scan = lib
        .try_scan(&[&lib.music], ScanOptions::default(), move |p| {
            if p.phase == RefreshPhase::CheckingFiles
                && let Some((from, to)) = landing.lock().unwrap().take()
            {
                rename(&from, &to);
            }
        })
        .await
        .unwrap();

    lib.assert_history_is_at(&history, &new).await;
    assert_eq!(counts(&scan), (0, 1, 0));
}

#[tokio::test]
async fn a_failed_check_does_not_hide_the_new_songs() {
    let lib = Lib::new("failed_check").await;
    let gone = lib.music.join("gone.opus");
    song(OPUS, &gone, "Gone", 2);
    lib.scan_all().await;
    std::fs::remove_file(&gone).unwrap();
    lib.fail_deletions().await;

    // Without anything new there is nothing to report but the error.
    let nothing_new = lib
        .try_scan(&[&lib.music], ScanOptions::default(), |_| {})
        .await;
    assert!(matches!(nothing_new, Err(LibraryError::Storage(_))));

    std::fs::remove_file(lib.backup()).unwrap();
    song(OPUS, &lib.music.join("added.opus"), "Added", 3);
    let scan = lib.scan(&[&lib.music]).await;

    assert_eq!(counts(&scan), (1, 0, 0));
    assert_eq!(scan.scan.errors, 1);
}
