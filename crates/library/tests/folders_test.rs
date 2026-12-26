//! Quick "check for changes" and library folder removal.

use library::{
    LibraryError, LibraryScanner, RefreshMode, RefreshPhase, RefreshSummary,
    SETTING_LIBRARY_MOUNT_POINTS, refresh_changed_paths, refresh_library, remove_folder,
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
    copy_with_tags(dest, title, "Artist", "Album");
}

fn copy_with_tags(dest: &Path, title: &str, artist: &str, album: &str) {
    copy_of("test_sine_440hz.opus", dest, title, artist, album, None);
}

/// Copies `fixture` to `dest` and tags it.
fn copy_of(
    fixture: &str,
    dest: &Path,
    title: &str,
    artist: &str,
    album: &str,
    track_no: Option<u32>,
) {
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
    tag.set_artist(artist.to_string());
    tag.set_album(album.to_string());
    match track_no {
        Some(number) => tag.set_track(number),
        None => tag.remove_track(),
    }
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

    /// What folder watching does with the audio files it was told about.
    async fn changed(&self, roots: &[PathBuf], paths: &[&Path]) -> RefreshSummary {
        self.try_changed(roots, paths).await.unwrap()
    }

    async fn try_changed(
        &self,
        roots: &[PathBuf],
        paths: &[&Path],
    ) -> Result<RefreshSummary, LibraryError> {
        refresh_changed_paths(
            &self.scanner,
            &self.db,
            roots,
            paths.iter().map(|p| p.to_path_buf()).collect(),
            Some(self.work.join(format!("backup-{}.db", rand_suffix()))),
        )
        .await
    }

    /// Makes every following write that `event` describes fail.
    async fn fail_on(&self, event: &str) {
        let sql = format!(
            "CREATE TRIGGER fail_writes BEFORE {event} \
             BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;"
        );
        sqlx::query(sqlx::AssertSqlSafe(sql))
            .execute(self.db.pool())
            .await
            .unwrap();
    }

    /// Makes moving a track to an album of another artist fail, which only a regrouping does.
    async fn fail_regrouping(&self) {
        self.fail_on("UPDATE OF album_id ON tracks WHEN NEW.album_artist IS NOT OLD.album_artist")
            .await;
    }

    /// Merges the track at `copy` into the one at `kept`. Returns the id of the kept track.
    async fn merge_copy(&self, kept: &Path, copy: &Path) -> i64 {
        let (keeper, other) = (self.id_of(kept).await, self.id_of(copy).await);
        self.db
            .merge_tracks(keeper, &[other], &[copy.display().to_string()])
            .await
            .unwrap();
        keeper
    }

    /// A new playlist holding only `track_id`.
    async fn playlist_with(&self, track_id: i64) -> i64 {
        let name = format!("Mix {track_id}");
        let playlist = self.db.create_playlist(&name).await.unwrap();
        self.db
            .add_track_to_playlist(playlist, track_id)
            .await
            .unwrap();
        playlist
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

#[tokio::test]
async fn a_deleted_merged_copy_leaves_its_track_alone() {
    let lib = Lib::new("copy_gone").await;
    let root = lib.work.join("Music");
    let kept = root.join("Rip A").join("song.opus");
    let copy = root.join("Rip B").join("song.opus");
    tagged_copy(&kept, "Song");
    tagged_copy(&copy, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    let keeper = lib.merge_copy(&kept, &copy).await;
    let playlist = lib.playlist_with(keeper).await;

    std::fs::remove_file(&copy).unwrap();
    let summary = lib.changed(std::slice::from_ref(&root), &[&copy]).await;

    assert!(!summary.has_changes(), "{summary:?}");
    assert_eq!(lib.paths().await, vec![kept.display().to_string()]);
    assert_eq!(lib.id_of(&kept).await, keeper);
    assert_eq!(lib.db.get_playlist_tracks(playlist).await.unwrap().len(), 1);
    assert!(lib.db.list_track_aliases().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_deleted_file_with_a_merged_copy_moves_to_it() {
    let lib = Lib::new("keeper_gone").await;
    let root = lib.work.join("Music");
    let kept = root.join("Rip A").join("song.opus");
    let copy = root.join("Rip B").join("song.opus");
    tagged_copy(&kept, "Song");
    tagged_copy(&copy, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    let keeper = lib.merge_copy(&kept, &copy).await;

    std::fs::remove_file(&kept).unwrap();
    let summary = lib.changed(std::slice::from_ref(&root), &[&kept]).await;

    assert_eq!((summary.relinked, summary.missing_removed), (1, 0));
    assert_eq!(lib.paths().await, vec![copy.display().to_string()]);
    assert_eq!(lib.id_of(&copy).await, keeper);
    assert!(lib.db.list_track_aliases().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_renamed_file_keeps_its_playlists() {
    let lib = Lib::new("renamed").await;
    let root = lib.work.join("Music");
    let old = root.join("old.opus");
    let new = root.join("new.opus");
    tagged_copy(&old, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    let playlist = lib.playlist_with(lib.id_of(&old).await).await;

    std::fs::rename(&old, &new).unwrap();
    let summary = lib
        .changed(std::slice::from_ref(&root), &[&old, &new])
        .await;

    assert_eq!((summary.relinked, summary.missing_removed), (1, 0));
    assert_eq!(lib.paths().await, vec![new.display().to_string()]);
    assert_eq!(lib.db.get_playlist_tracks(playlist).await.unwrap().len(), 1);
}

#[tokio::test]
async fn a_renamed_file_is_not_taken_for_an_older_song_like_it() {
    let lib = Lib::new("renamed_twin").await;
    let root = lib.work.join("Music");
    let twin = root.join("twin.opus");
    let (old, new) = (root.join("old.opus"), root.join("new.opus"));
    tagged_copy(&twin, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    tagged_copy(&old, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    let playlist = lib.playlist_with(lib.id_of(&old).await).await;

    std::fs::rename(&old, &new).unwrap();
    lib.changed(std::slice::from_ref(&root), &[&old, &new])
        .await;

    let in_playlist = lib.db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(in_playlist.len(), 1);
    assert_eq!(in_playlist[0].path, new.display().to_string());
    assert_eq!(lib.paths().await.len(), 2);
}

/// Renames every `(old, new)` pair at once and checks that the plays and the playlist of each song
/// went along with its own file.
async fn assert_each_keeps_its_history(lib: &Lib, root: &Path, renames: &[(PathBuf, PathBuf)]) {
    let mut playlists = Vec::new();
    for (n, (old, _)) in renames.iter().enumerate() {
        let id = lib.id_of(old).await;
        sqlx::query("UPDATE tracks SET play_count = ?1 WHERE id = ?2;")
            .bind(10 + n as i64)
            .bind(id)
            .execute(lib.db.pool())
            .await
            .unwrap();
        playlists.push(lib.playlist_with(id).await);
    }
    let reported: Vec<&Path> = renames
        .iter()
        .flat_map(|(old, new)| [old.as_path(), new.as_path()])
        .collect();
    for (old, new) in renames {
        std::fs::rename(old, new).unwrap();
    }

    let summary = lib.changed(&[root.to_path_buf()], &reported).await;

    assert_eq!(
        (summary.relinked, summary.missing_removed),
        (renames.len(), 0)
    );
    assert_eq!(lib.paths().await.len(), renames.len());
    for (n, (_, new)) in renames.iter().enumerate() {
        let in_playlist = lib.db.get_playlist_tracks(playlists[n]).await.unwrap();
        assert_eq!(in_playlist.len(), 1);
        assert_eq!(in_playlist[0].path, new.display().to_string());
        assert_eq!(in_playlist[0].play_count, Some(10 + n as i64));
    }
}

#[tokio::test]
async fn a_song_in_two_formats_renamed_at_once_keeps_both_histories() {
    let lib = Lib::new("two_formats").await;
    let root = lib.work.join("Music");
    let renames = ["flac", "mp3"].map(|ext| {
        let old = root.join(format!("01 Song.{ext}"));
        let fixture = format!("tagged/tone.{ext}");
        copy_of(&fixture, &old, "Song", "Artist", "Album", Some(1));
        (old, root.join(format!("01 - Song.{ext}")))
    });
    lib.check(std::slice::from_ref(&root)).await;
    assert_eq!(lib.paths().await.len(), 2);

    assert_each_keeps_its_history(&lib, &root, &renames).await;
}

#[tokio::test]
async fn songs_of_one_name_on_an_album_renamed_at_once_keep_their_histories() {
    let lib = Lib::new("interludes").await;
    let root = lib.work.join("Music");
    // The new names sort the other way round, so the order of the files gives nothing away.
    let renames = [(3, "c"), (7, "b"), (11, "a")].map(|(number, name)| {
        let old = root.join(format!("{number:02} Interlude.opus"));
        let fixture = "test_sine_440hz.opus";
        copy_of(fixture, &old, "Interlude", "Artist", "Album", Some(number));
        (old, root.join(format!("{name}.opus")))
    });
    lib.check(std::slice::from_ref(&root)).await;
    assert_eq!(lib.paths().await.len(), 3);

    assert_each_keeps_its_history(&lib, &root, &renames).await;
}

#[tokio::test]
async fn a_renamed_song_without_a_new_file_of_its_own_joins_a_known_copy() {
    let lib = Lib::new("known_copy").await;
    let root = lib.work.join("Music");
    let (twin, gone) = (root.join("twin.opus"), root.join("gone.opus"));
    let (old, new) = (root.join("old.opus"), root.join("new.opus"));
    for song in [&twin, &gone, &old] {
        tagged_copy(song, "Song");
    }
    lib.check(std::slice::from_ref(&root)).await;
    let of_old = lib.playlist_with(lib.id_of(&old).await).await;
    let of_gone = lib.playlist_with(lib.id_of(&gone).await).await;

    std::fs::rename(&old, &new).unwrap();
    std::fs::remove_file(&gone).unwrap();
    let summary = lib
        .changed(std::slice::from_ref(&root), &[&old, &new, &gone])
        .await;

    assert_eq!((summary.relinked, summary.missing_removed), (2, 0));
    let mut homes = Vec::new();
    for playlist in [of_old, of_gone] {
        let tracks = lib.db.get_playlist_tracks(playlist).await.unwrap();
        homes.extend(tracks.into_iter().map(|track| track.path));
    }
    homes.sort();
    assert_eq!(homes, [&new, &twin].map(|path| path.display().to_string()));
}

#[tokio::test]
async fn a_deleted_song_joins_the_new_file_of_a_renamed_song_like_it() {
    let lib = Lib::new("one_new_file").await;
    let root = lib.work.join("Music");
    let (flac, mp3) = (root.join("01 Song.flac"), root.join("01 Song.mp3"));
    for (fixture, song) in [("tagged/tone.flac", &flac), ("tagged/tone.mp3", &mp3)] {
        copy_of(fixture, song, "Song", "Artist", "Album", Some(1));
    }
    lib.check(std::slice::from_ref(&root)).await;
    let of_flac = lib.playlist_with(lib.id_of(&flac).await).await;
    let of_mp3 = lib.playlist_with(lib.id_of(&mp3).await).await;

    let new = root.join("01 - Song.flac");
    std::fs::rename(&flac, &new).unwrap();
    std::fs::remove_file(&mp3).unwrap();
    let (summary, _) = lib.check(std::slice::from_ref(&root)).await;

    assert_eq!((summary.relinked, summary.missing_removed), (2, 0));
    assert_eq!(lib.paths().await, [new.display().to_string()]);
    for playlist in [of_flac, of_mp3] {
        let tracks = lib.db.get_playlist_tracks(playlist).await.unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].path, new.display().to_string());
    }
}

#[tokio::test]
async fn a_deleted_file_is_removed_after_a_backup() {
    let lib = Lib::new("deleted").await;
    let root = lib.work.join("Music");
    let (kept, gone) = (root.join("kept.opus"), root.join("gone.opus"));
    tagged_copy(&kept, "Kept");
    tagged_copy(&gone, "Gone");
    lib.check(std::slice::from_ref(&root)).await;

    std::fs::remove_file(&gone).unwrap();
    let summary = lib.changed(std::slice::from_ref(&root), &[&gone]).await;

    assert_eq!((summary.relinked, summary.missing_removed), (0, 1));
    let backup = summary.backup_path.expect("a backup before removing rows");
    assert!(backup.exists(), "{}", backup.display());
    assert_eq!(lib.paths().await, vec![kept.display().to_string()]);
}

#[tokio::test]
async fn a_vanished_file_on_an_absent_drive_is_kept() {
    let lib = Lib::new("unplugged").await;
    let root = lib.work.join("Music");
    let drive = root.join("usb");
    let remote = drive.join("remote.opus");
    tagged_copy(&root.join("local.opus"), "Local");
    tagged_copy(&remote, "Remote");
    lib.check(std::slice::from_ref(&root)).await;
    // What an earlier check records while the drive is mounted.
    lib.db
        .set_app_setting(
            SETTING_LIBRARY_MOUNT_POINTS,
            &serde_json::to_string(&[drive.display().to_string()]).unwrap(),
        )
        .await
        .unwrap();

    // Unplugged: the mount point stays behind, empty.
    std::fs::remove_file(&remote).unwrap();
    let summary = lib.changed(std::slice::from_ref(&root), &[&remote]).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
    assert_eq!(lib.paths().await.len(), 2);
}

#[tokio::test]
async fn a_changed_file_is_read_without_a_backup() {
    let lib = Lib::new("edited").await;
    let root = lib.work.join("Music");
    let song = root.join("song.opus");
    tagged_copy(&song, "Before");
    lib.check(std::slice::from_ref(&root)).await;

    tagged_copy(&song, "After!");
    let summary = lib.changed(std::slice::from_ref(&root), &[&song]).await;

    assert_eq!(summary.tags_reread, 1);
    assert_eq!(summary.backup_path, None, "reading tags destroys nothing");
    assert_eq!(lib.db.list_tracks().await.unwrap()[0].title, "After!");
}

#[tokio::test]
async fn an_unknown_vanished_path_changes_nothing() {
    let lib = Lib::new("unknown").await;
    let root = lib.work.join("Music");
    tagged_copy(&root.join("song.opus"), "Song");
    lib.check(std::slice::from_ref(&root)).await;

    let summary = lib
        .changed(
            std::slice::from_ref(&root),
            &[&root.join("half-downloaded.opus")],
        )
        .await;

    assert_eq!(summary, RefreshSummary::default());
    assert_eq!(lib.paths().await.len(), 1);
}

#[tokio::test]
async fn a_percent_in_a_vanished_name_never_removes_another_song() {
    let lib = Lib::new("percent").await;
    let root = lib.work.join("Music");
    let song = root.join("a b.opus");
    tagged_copy(&song, "Song");
    lib.check(std::slice::from_ref(&root)).await;

    let summary = lib
        .changed(std::slice::from_ref(&root), &[&root.join("a%20b.opus")])
        .await;

    assert!(!summary.has_changes(), "{summary:?}");
    assert_eq!(lib.paths().await, vec![song.display().to_string()]);
}

#[tokio::test]
async fn a_changed_album_tag_is_regrouped() {
    let lib = Lib::new("regrouped").await;
    let root = lib.work.join("Music");
    let (one, two) = (root.join("1.opus"), root.join("2.opus"));
    copy_with_tags(&one, "One", "Artist", "Mixtape");
    copy_with_tags(&two, "Two", "Guest", "Single");
    lib.check(std::slice::from_ref(&root)).await;

    // Two artists on one album in one folder: only the regrouping knows that they belong together.
    copy_with_tags(&two, "Two", "Guest", "Mixtape");
    let summary = lib.changed(std::slice::from_ref(&root), &[&two]).await;

    assert!(summary.albums_regrouped > 0, "{summary:?}");
    let albums: Vec<Option<i64>> = lib
        .db
        .list_tracks()
        .await
        .unwrap()
        .into_iter()
        .map(|track| track.album_id)
        .collect();
    assert_eq!(albums.len(), 2);
    assert!(albums[0].is_some());
    assert_eq!(albums[0], albums[1]);
}

/// A song in the music folder whose merged copy is on a drive that was just unplugged.
struct CopyUnplugged {
    lib: Lib,
    roots: [PathBuf; 2],
    kept: PathBuf,
    keeper: i64,
    playlist: i64,
}

impl CopyUnplugged {
    async fn new(name: &str) -> Self {
        let lib = Lib::new(name).await;
        let (root, archive) = (lib.work.join("Music"), lib.work.join("Archive"));
        let (kept, copy) = (root.join("song.opus"), archive.join("song.opus"));
        // An empty folder would look like an unplugged drive.
        tagged_copy(&root.join("other.opus"), "Other");
        tagged_copy(&kept, "Song");
        tagged_copy(&copy, "Song");
        let roots = [root, archive.clone()];
        lib.check(&roots).await;
        let keeper = lib.merge_copy(&kept, &copy).await;
        let playlist = lib.playlist_with(keeper).await;
        std::fs::rename(&archive, lib.work.join("unplugged")).unwrap();
        Self {
            lib,
            roots,
            kept,
            keeper,
            playlist,
        }
    }

    async fn playlist_paths(&self) -> Vec<String> {
        let tracks = self.lib.db.get_playlist_tracks(self.playlist).await;
        tracks.unwrap().into_iter().map(|t| t.path).collect()
    }
}

#[tokio::test]
async fn a_deleted_file_whose_copy_is_on_an_unplugged_drive_is_kept() {
    let song = CopyUnplugged::new("copy_unplugged").await;

    std::fs::remove_file(&song.kept).unwrap();
    let summary = song.lib.changed(&song.roots, &[&song.kept]).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 0));
    // The song stays missing until the drive is back. A copy of the database at every check
    // until then would push out the ones worth keeping.
    assert_eq!(summary.backup_path, None);
    assert_eq!(song.lib.id_of(&song.kept).await, song.keeper);
    assert_eq!(
        song.playlist_paths().await,
        [song.kept.display().to_string()]
    );
}

#[tokio::test]
async fn a_renamed_file_whose_copy_is_on_an_unplugged_drive_keeps_its_playlists() {
    let song = CopyUnplugged::new("renamed_unplugged").await;
    let new = song.roots[0].join("new.opus");

    std::fs::rename(&song.kept, &new).unwrap();
    let summary = song.lib.changed(&song.roots, &[&song.kept, &new]).await;

    assert_eq!(
        (
            summary.relinked,
            summary.unavailable_kept,
            summary.missing_removed
        ),
        (1, 0, 0)
    );
    let backup = summary.backup_path.expect("a backup before moving a row");
    assert!(backup.exists(), "{}", backup.display());
    assert_eq!(song.playlist_paths().await, [new.display().to_string()]);
    assert_eq!(song.lib.paths().await.len(), 2);
}

#[tokio::test]
async fn a_failed_regrouping_does_not_hide_a_changed_file() {
    let lib = Lib::new("regroup_fails").await;
    let root = lib.work.join("Music");
    let (one, two) = (root.join("1.opus"), root.join("2.opus"));
    copy_with_tags(&one, "One", "Artist", "Mixtape");
    copy_with_tags(&two, "Two", "Guest", "Single");
    lib.check(std::slice::from_ref(&root)).await;

    copy_with_tags(&two, "Two", "Guest", "Mixtape");
    lib.fail_regrouping().await;
    let summary = lib.changed(std::slice::from_ref(&root), &[&two]).await;

    assert_eq!((summary.tags_reread, summary.albums_regrouped), (1, 0));
}

#[tokio::test]
async fn a_failed_regrouping_does_not_hide_a_removed_song() {
    let lib = Lib::new("regroup_fails_removal").await;
    let root = lib.work.join("Music");
    let (one, two) = (root.join("1.opus"), root.join("2.opus"));
    let gone = root.join("gone.opus");
    copy_with_tags(&one, "One", "Artist", "Mixtape");
    copy_with_tags(&gone, "Gone", "Artist", "Mixtape");
    lib.check(std::slice::from_ref(&root)).await;

    // The refresh finds this one by itself. It has another artist, so its album needs regrouping.
    copy_with_tags(&two, "Two", "Guest", "Mixtape");
    std::fs::remove_file(&gone).unwrap();
    lib.fail_regrouping().await;
    let summary = lib.changed(std::slice::from_ref(&root), &[&gone]).await;

    assert_eq!((summary.missing_removed, summary.albums_regrouped), (1, 0));
    assert_eq!(lib.paths().await.len(), 2);
}

#[tokio::test]
async fn a_failed_scan_does_not_hide_a_renamed_file() {
    let lib = Lib::new("scan_fails").await;
    let root = lib.work.join("Music");
    let (old, new) = (root.join("old.opus"), root.join("new.opus"));
    let other = root.join("other.opus");
    tagged_copy(&old, "Song");
    tagged_copy(&other, "Other");
    lib.check(std::slice::from_ref(&root)).await;
    // The refresh skips this unchanged file; only the scan of the reported paths writes it.
    lib.fail_on("UPDATE ON tracks WHEN OLD.title = 'Other'")
        .await;

    std::fs::rename(&old, &new).unwrap();
    let summary = lib
        .changed(std::slice::from_ref(&root), &[&old, &new, &other])
        .await;

    assert_eq!((summary.relinked, summary.errors), (1, 1));
}

#[tokio::test]
async fn a_failed_scan_is_an_error_when_nothing_changed_before_it() {
    let lib = Lib::new("scan_fails_alone").await;
    let root = lib.work.join("Music");
    let song = root.join("song.opus");
    tagged_copy(&song, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    lib.fail_on("UPDATE ON tracks").await;

    let result = lib.try_changed(std::slice::from_ref(&root), &[&song]).await;

    assert!(
        matches!(result, Err(LibraryError::Storage(_))),
        "expected a storage error, got {result:?}"
    );
}

/// A quick check during which `change` happens after the folders were walked and before any row is
/// deleted. Also returns how often the folders were walked.
async fn check_with_change(
    lib: &Lib,
    roots: &[PathBuf],
    change: impl FnOnce() + Send + 'static,
) -> (RefreshSummary, usize) {
    let change = Mutex::new(Some(change));
    let walks = Arc::new(Mutex::new(0));
    let counter = walks.clone();
    let summary = refresh_library(
        &lib.scanner,
        &lib.db,
        roots,
        RefreshMode::Quick,
        None,
        move |p| {
            if p.phase == RefreshPhase::ReadingTags && (p.processed, p.total) == (0, 0) {
                *counter.lock().unwrap() += 1;
            }
            // The last report of the file check: every row has been looked up by now.
            if p.phase == RefreshPhase::CheckingFiles
                && p.processed == p.total
                && let Some(change) = change.lock().unwrap().take()
            {
                change();
            }
        },
    )
    .await
    .unwrap();
    let walks = *walks.lock().unwrap();
    (summary, walks)
}

#[tokio::test]
async fn a_file_that_lands_in_a_folder_already_walked_keeps_its_playlists() {
    let lib = Lib::new("lands_late").await;
    let root = lib.work.join("Music");
    let old = root.join("Unsorted").join("song.opus");
    let new = root.join("Artist").join("1.opus");
    tagged_copy(&root.join("Artist").join("other.opus"), "Other");
    tagged_copy(&old, "Song");
    lib.check(std::slice::from_ref(&root)).await;
    let playlist = lib.playlist_with(lib.id_of(&old).await).await;

    // On its way from one folder to the other while the check walks them.
    let on_its_way = lib.work.join("song.opus");
    std::fs::rename(&old, &on_its_way).unwrap();
    let landing = new.clone();
    let (summary, _) = check_with_change(&lib, std::slice::from_ref(&root), move || {
        std::fs::rename(on_its_way, landing).unwrap();
    })
    .await;

    assert_eq!((summary.relinked, summary.missing_removed), (1, 0));
    let in_playlist = lib.db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(in_playlist.len(), 1);
    assert_eq!(in_playlist[0].path, new.display().to_string());
    assert_eq!(lib.paths().await.len(), 2);
}

#[tokio::test]
async fn a_late_file_gets_its_own_song_even_if_a_song_like_it_moved_too() {
    let lib = Lib::new("late_twin").await;
    let root = lib.work.join("Music");
    let moves = ["flac", "mp3"].map(|ext| {
        let old = root.join("Unsorted").join(format!("song.{ext}"));
        let fixture = format!("tagged/tone.{ext}");
        copy_of(&fixture, &old, "Song", "Artist", "Album", Some(1));
        (old, root.join("Artist").join(format!("1.{ext}")))
    });
    lib.check(std::slice::from_ref(&root)).await;
    let mut playlists = Vec::new();
    for (old, _) in &moves {
        playlists.push(lib.playlist_with(lib.id_of(old).await).await);
    }

    // The first has arrived before the check, the second is still on its way.
    std::fs::create_dir_all(root.join("Artist")).unwrap();
    std::fs::rename(&moves[0].0, &moves[0].1).unwrap();
    let on_its_way = lib.work.join("song.mp3");
    std::fs::rename(&moves[1].0, &on_its_way).unwrap();
    let landing = moves[1].1.clone();
    let (summary, _) = check_with_change(&lib, std::slice::from_ref(&root), move || {
        std::fs::rename(on_its_way, landing).unwrap();
    })
    .await;

    assert_eq!((summary.relinked, summary.missing_removed), (2, 0));
    for (playlist, (_, new)) in playlists.into_iter().zip(&moves) {
        let tracks = lib.db.get_playlist_tracks(playlist).await.unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].path, new.display().to_string());
    }
}

#[tokio::test]
async fn the_folders_are_walked_once_when_no_song_has_to_go() {
    let lib = Lib::new("one_walk").await;
    let root = lib.work.join("Music");
    let (old, new) = (root.join("old.opus"), root.join("new.opus"));
    tagged_copy(&old, "Song");
    lib.check(std::slice::from_ref(&root)).await;

    std::fs::rename(&old, &new).unwrap();
    let (summary, walks) = check_with_change(&lib, std::slice::from_ref(&root), || {}).await;

    assert_eq!((summary.relinked, walks), (1, 1));
}

#[tokio::test]
async fn a_second_look_counts_an_unavailable_song_once() {
    let song = CopyUnplugged::new("second_look").await;
    let gone = song.roots[0].join("gone.opus");
    tagged_copy(&gone, "Gone");
    song.lib.check(&song.roots).await;

    std::fs::remove_file(&song.kept).unwrap();
    std::fs::remove_file(&gone).unwrap();
    let (summary, _) = song.lib.check(&song.roots).await;

    assert_eq!((summary.unavailable_kept, summary.missing_removed), (1, 1));
}
