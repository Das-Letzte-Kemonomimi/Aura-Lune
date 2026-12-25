//! Commands that change the listener's own files: renaming songs.

use audio_engine::AudioEngine;
use auralune_desktop::commands::renamer::rename_tracks;
use gstreamer as gst;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use storage::{Database, TrackRecord};

/// A music folder with a library and an engine that plays nothing. Removed afterwards.
struct Library {
    dir: PathBuf,
    db: Database,
    engine: Arc<AudioEngine>,
}

impl Library {
    async fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("auralune-files-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("music")).unwrap();
        gst::init().unwrap();
        let sink = gst::ElementFactory::make("fakesink").build().unwrap();
        Self {
            // The library follows a renamed file by its real path.
            dir: domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap()),
            db: Database::new_in_memory().await.unwrap(),
            engine: Arc::new(AudioEngine::with_sink(sink).unwrap()),
        }
    }

    /// A path in the music folder.
    fn path(&self, name: &str) -> PathBuf {
        self.dir.join("music").join(name)
    }

    /// A file in the music folder that the library does not know. Its content is its name.
    fn add_file(&self, name: &str) -> PathBuf {
        let path = self.path(name);
        std::fs::write(&path, name).unwrap();
        path
    }

    async fn add_row(&self, path: &Path) -> i64 {
        let track = track_at(path);
        self.db.upsert_track(&track).await.unwrap();
        let found = self.db.get_track_by_path(&track.path).await.unwrap();
        found.unwrap().id
    }

    /// A song: a file and its row in the library.
    async fn add_song(&self, name: &str) -> i64 {
        let path = self.add_file(name);
        self.add_row(&path).await
    }

    async fn rename(&self, items: &[(i64, &Path)], allow_overwrite: bool) -> usize {
        let items = items.iter().map(|(id, to)| (*id, text(to))).collect();
        rename_tracks(&self.db, &self.engine, items, allow_overwrite)
            .await
            .unwrap()
    }

    /// The file the library has for a track.
    async fn file_of(&self, id: i64) -> PathBuf {
        let track = self.db.get_track_by_id(id).await.unwrap().unwrap();
        PathBuf::from(track.path)
    }

    /// What is in the file the library has for a track.
    async fn content_of(&self, id: i64) -> String {
        content(&self.file_of(id).await)
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn text(path: &Path) -> String {
    path.to_str().unwrap().to_string()
}

fn content(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap()
}

fn track_at(path: &Path) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: text(path),
        title: "Old title".to_string(),
        artist: "Old artist".to_string(),
        album_artist: None,
        album_id: None,
        disc_no: None,
        track_no: None,
        duration_ms: 1_000,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 1_000,
        modified_time: 1_700_000_000,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        bpm: None,
        initial_key: None,
        replaygain_track_gain: None,
        replaygain_track_peak: None,
        rating: None,
        added_at: None,
        genre: None,
        tag_version: None,
        album_artist_tag: None,
        is_compilation: None,
        audio_md5: None,
        year: None,
        composer: None,
        source: None,
        source_url: None,
    }
}

#[tokio::test]
async fn a_rename_moves_the_file_and_the_library_follows() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let target = lib.path("b.flac");

    assert_eq!(lib.rename(&[(id, &target)], false).await, 1);
    assert!(!lib.path("a.flac").exists());
    assert_eq!(content(&target), "a.flac");
    assert_eq!(lib.file_of(id).await, target);
}

#[tokio::test]
async fn a_rename_can_create_folders_below_the_song() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let target = lib.path("Artist").join("Album").join("01 - Song.flac");

    assert_eq!(lib.rename(&[(id, &target)], false).await, 1);
    assert_eq!(content(&target), "a.flac");
    assert_eq!(lib.file_of(id).await, target);
}

#[tokio::test]
async fn targets_outside_the_folder_or_with_another_ending_are_refused() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let source = lib.path("a.flac");
    let outside = lib.dir.join("other");
    std::fs::create_dir_all(&outside).unwrap();

    for target in [
        outside.join("a.flac"),
        lib.dir.join("a.flac"),
        lib.path("..").join("other").join("a.flac"),
        lib.path("a.sh"),
        lib.path("a.txt"),
        lib.path("a"),
        PathBuf::from("b.flac"),
    ] {
        let renamed = lib.rename(&[(id, &target)], true).await;
        assert_eq!(renamed, 0, "{}", target.display());
        assert_eq!(content(&source), "a.flac");
        assert_eq!(lib.file_of(id).await, source);
    }
    assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);
}

#[tokio::test]
async fn an_existing_file_is_kept_unless_overwriting_is_allowed() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let target = lib.add_file("b.flac");

    assert_eq!(lib.rename(&[(id, &target)], false).await, 0);
    assert_eq!(content(&target), "b.flac");
    assert_eq!(lib.content_of(id).await, "a.flac");
    assert_eq!(lib.file_of(id).await, lib.path("a.flac"));

    assert_eq!(lib.rename(&[(id, &target)], true).await, 1);
    assert_eq!(content(&target), "a.flac");
    assert_eq!(lib.file_of(id).await, target);
}

#[tokio::test]
async fn one_bad_item_does_not_stop_the_others() {
    let lib = Library::new().await;
    let missing = lib.add_row(&lib.path("missing.flac")).await;
    let good = lib.add_song("a.flac").await;
    let items = [
        (missing, lib.path("x.flac")),
        (good + 100, lib.path("y.flac")),
        (good, lib.path("b.flac")),
    ];

    let items = items.each_ref().map(|(id, to)| (*id, to.as_path()));
    assert_eq!(lib.rename(&items, false).await, 1);
    assert_eq!(content(&lib.path("b.flac")), "a.flac");
    assert_eq!(lib.file_of(missing).await, lib.path("missing.flac"));
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_is_never_replaced_nor_followed_out_of_the_folder() {
    use std::os::unix::fs::symlink;

    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let outside = lib.dir.join("other");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("theirs.flac"), "theirs").unwrap();
    symlink(outside.join("theirs.flac"), lib.path("link.flac")).unwrap();
    symlink(&outside, lib.path("linked")).unwrap();
    symlink(lib.path("nowhere"), lib.path("dangling.flac")).unwrap();

    for name in [
        "link.flac",
        "dangling.flac",
        "linked/theirs.flac",
        "linked/new.flac",
    ] {
        assert_eq!(
            lib.rename(&[(id, &lib.path(name))], true).await,
            0,
            "{name}"
        );
        assert_eq!(lib.content_of(id).await, "a.flac");
    }
    assert_eq!(content(&outside.join("theirs.flac")), "theirs");
    assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 1);
    assert!(lib.path("link.flac").is_symlink());
}
