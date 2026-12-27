//! Commands that change the listener's own files: renaming songs and editing their tags.

use audio_engine::{AudioEngine, TrackMetadataFullDto, read_track_metadata};
use auralune_desktop::commands::error::{CommandError, ErrorCode};
use auralune_desktop::commands::metadata::save_track_tags;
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
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, name).unwrap();
        path
    }

    /// Another spelling of the file `name`. Where the drive tells capitals apart, a hard link
    /// makes both names lead to the one file.
    fn also_spelled(&self, name: &str, other: &str) -> PathBuf {
        let path = self.path(other);
        if !path.exists() {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::hard_link(self.path(name), &path).unwrap();
        }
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

    /// A real, tagged audio file in the music folder.
    fn add_tone(&self, name: &str) -> PathBuf {
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/tagged/tone.flac");
        let path = self.path(name);
        std::fs::copy(fixture, &path).unwrap();
        path
    }

    async fn save_tags(&self, id: i64, path: &str) -> Result<(), CommandError> {
        save_track_tags(&self.db, &self.engine, id, path, new_tags()).await
    }

    async fn title_of(&self, id: i64) -> String {
        self.db.get_track_by_id(id).await.unwrap().unwrap().title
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

fn new_tags() -> TrackMetadataFullDto {
    TrackMetadataFullDto {
        title: "New title".to_string(),
        artist: "New artist".to_string(),
        album: Some("New album".to_string()),
        track_no: Some(7),
        ..TrackMetadataFullDto::default()
    }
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
        cover_hash: None,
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

#[tokio::test]
async fn two_songs_with_one_target_never_replace_each_other() {
    let lib = Library::new().await;
    let first = lib.add_song("a.flac").await;
    let second = lib.add_song("b.flac").await;
    let target = lib.path("c.flac");

    let renamed = lib
        .rename(&[(first, &target), (second, &target)], true)
        .await;
    assert_eq!(renamed, 1);
    assert_eq!(lib.content_of(first).await, "a.flac");
    assert_eq!(lib.content_of(second).await, "b.flac");
    assert_eq!(content(&target), "a.flac");
}

#[tokio::test]
async fn a_file_of_another_library_track_is_not_overwritten() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let other = lib.add_song("b.flac").await;

    assert_eq!(lib.rename(&[(id, &lib.path("b.flac"))], true).await, 0);
    assert_eq!(lib.content_of(id).await, "a.flac");
    assert_eq!(lib.content_of(other).await, "b.flac");
}

#[tokio::test]
async fn a_merged_copy_is_not_overwritten() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let keeper = lib.add_song("b.flac").await;
    let copy = lib.add_song("copy.flac").await;
    let copy_path = lib.path("copy.flac");
    lib.db
        .merge_tracks(keeper, &[copy], &[text(&copy_path)])
        .await
        .unwrap();

    for track in [id, keeper] {
        assert_eq!(lib.rename(&[(track, &copy_path)], true).await, 0);
    }
    assert_eq!(content(&copy_path), "copy.flac");
    assert_eq!(lib.content_of(id).await, "a.flac");
    assert_eq!(lib.content_of(keeper).await, "b.flac");
}

/// The library can hold a path that goes through a link, while the file is renamed at its real one.
#[cfg(unix)]
#[tokio::test]
async fn a_file_of_a_track_reached_through_a_link_is_not_overwritten() {
    let lib = Library::new().await;
    lib.add_file("a.flac");
    lib.add_file("b.flac");
    let linked = lib.dir.join("linked");
    std::os::unix::fs::symlink(lib.dir.join("music"), &linked).unwrap();
    let id = lib.add_row(&linked.join("a.flac")).await;
    let other = lib.add_row(&linked.join("b.flac")).await;

    assert_eq!(lib.rename(&[(id, &linked.join("b.flac"))], true).await, 0);
    assert_eq!(lib.content_of(id).await, "a.flac");
    assert_eq!(lib.content_of(other).await, "b.flac");
}

#[tokio::test]
async fn a_name_freed_earlier_in_the_batch_can_be_used() {
    let lib = Library::new().await;
    let first = lib.add_song("a.flac").await;
    let second = lib.add_song("b.flac").await;
    let items = [(first, lib.path("c.flac")), (second, lib.path("a.flac"))];

    let items = items.each_ref().map(|(id, to)| (*id, to.as_path()));
    assert_eq!(lib.rename(&items, true).await, 2);
    assert_eq!(content(&lib.path("c.flac")), "a.flac");
    assert_eq!(content(&lib.path("a.flac")), "b.flac");
    assert_eq!(lib.file_of(first).await, lib.path("c.flac"));
    assert_eq!(lib.file_of(second).await, lib.path("a.flac"));
}

#[tokio::test]
async fn two_songs_swapping_names_are_both_kept() {
    let lib = Library::new().await;
    let first = lib.add_song("a.flac").await;
    let second = lib.add_song("b.flac").await;
    let items = [(first, lib.path("b.flac")), (second, lib.path("a.flac"))];

    let items = items.each_ref().map(|(id, to)| (*id, to.as_path()));
    lib.rename(&items, true).await;
    assert_eq!(lib.content_of(first).await, "a.flac");
    assert_eq!(lib.content_of(second).await, "b.flac");
}

/// Two spellings of one file on a drive that ignores capitals (exFAT, NTFS, many network drives).
const SPELLINGS: [(&str, &str); 3] = [
    ("Song.flac", "song.flac"),
    ("Hits/01.flac", "hits/01.flac"),
    ("ΟΔΟΣ.flac", "οδος.flac"),
];

#[tokio::test]
async fn songs_of_one_batch_with_names_that_differ_in_capitals_never_replace_each_other() {
    for (name, other_spelling) in SPELLINGS {
        let lib = Library::new().await;
        let first = lib.add_song("a.flac").await;
        let second = lib.add_song("b.flac").await;
        // Something is found under the second name, whether or not the drive ignores capitals.
        lib.add_file(other_spelling);
        let items = [(first, lib.path(name)), (second, lib.path(other_spelling))];

        let items = items.each_ref().map(|(id, to)| (*id, to.as_path()));
        assert_eq!(lib.rename(&items, true).await, 1, "{name}");
        assert_eq!(lib.content_of(first).await, "a.flac");
        assert_eq!(lib.content_of(second).await, "b.flac");
    }
}

#[tokio::test]
async fn a_library_file_is_recognised_with_other_capitals() {
    for (name, other_spelling) in SPELLINGS {
        let lib = Library::new().await;
        let id = lib.add_song("a.flac").await;
        let other = lib.add_song(name).await;
        let target = lib.also_spelled(name, other_spelling);

        assert_eq!(lib.rename(&[(id, &target)], true).await, 0, "{name}");
        assert_eq!(lib.content_of(id).await, "a.flac");
        assert_eq!(lib.content_of(other).await, name);
    }
}

#[tokio::test]
async fn a_merged_copy_is_recognised_with_other_capitals() {
    let lib = Library::new().await;
    let id = lib.add_song("a.flac").await;
    let keeper = lib.add_song("b.flac").await;
    let copy = lib.add_song("Copy.flac").await;
    let copy_path = lib.path("Copy.flac");
    lib.db
        .merge_tracks(keeper, &[copy], &[text(&copy_path)])
        .await
        .unwrap();
    let target = lib.also_spelled("Copy.flac", "copy.flac");

    assert_eq!(lib.rename(&[(id, &target)], true).await, 0);
    assert_eq!(lib.content_of(id).await, "a.flac");
    assert_eq!(content(&copy_path), "Copy.flac");
}

#[tokio::test]
async fn the_capitals_of_a_name_can_be_changed() {
    let lib = Library::new().await;
    let id = lib.add_song("song.flac").await;
    let target = lib.path("Song.flac");

    assert_eq!(lib.rename(&[(id, &target)], true).await, 1);
    assert_eq!(lib.file_of(id).await, target);
    assert_eq!(content(&target), "song.flac");
}

/// Linux drives usually tell capitals apart, so both names are free.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn new_names_that_differ_only_in_capitals_are_both_given() {
    let lib = Library::new().await;
    let first = lib.add_song("a.flac").await;
    let second = lib.add_song("b.flac").await;
    let items = [
        (first, lib.path("Song.flac")),
        (second, lib.path("song.flac")),
    ];

    let items = items.each_ref().map(|(id, to)| (*id, to.as_path()));
    assert_eq!(lib.rename(&items, true).await, 2);
    assert_eq!(content(&lib.path("Song.flac")), "a.flac");
    assert_eq!(content(&lib.path("song.flac")), "b.flac");
}

#[tokio::test]
async fn edited_tags_reach_the_file_and_the_library() {
    let lib = Library::new().await;
    let file = lib.add_tone("a.flac");
    let id = lib.add_row(&file).await;

    lib.save_tags(id, &text(&file)).await.unwrap();

    let written = read_track_metadata(&text(&file)).unwrap();
    assert_eq!(written.title, "New title");
    assert_eq!(written.artist, "New artist");
    assert_eq!(written.album.as_deref(), Some("New album"));
    assert_eq!(written.track_no, Some(7));

    let rows = lib.db.get_tracks_with_album_by_ids(&[id]).await.unwrap();
    let (track, album) = &rows[&id];
    assert_eq!(track.title, "New title");
    assert_eq!(track.artist, "New artist");
    assert_eq!(track.track_no, Some(7));
    assert_eq!(album.as_deref(), Some("New album"));
}

#[tokio::test]
async fn tags_are_only_written_to_the_file_of_the_track() {
    let lib = Library::new().await;
    let file = lib.add_tone("a.flac");
    let other = lib.add_tone("b.flac");
    let id = lib.add_row(&file).await;
    let before = std::fs::read(&file).unwrap();

    let error = lib.save_tags(id, &text(&other)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Validation);
    assert_eq!(std::fs::read(&file).unwrap(), before);
    assert_eq!(std::fs::read(&other).unwrap(), before);
    assert_eq!(lib.title_of(id).await, "Old title");
}

#[tokio::test]
async fn an_unknown_track_is_not_found() {
    let lib = Library::new().await;
    let file = lib.add_tone("a.flac");
    let before = std::fs::read(&file).unwrap();

    let error = lib.save_tags(1, &text(&file)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::NotFound);
    assert_eq!(std::fs::read(&file).unwrap(), before);
}

#[tokio::test]
async fn a_failed_write_leaves_the_library_as_it_was() {
    let lib = Library::new().await;
    let missing = lib.path("missing.flac");
    let id = lib.add_row(&missing).await;
    let error = lib.save_tags(id, &text(&missing)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::NotFound);
    assert_eq!(lib.title_of(id).await, "Old title");

    let garbage = lib.add_file("garbage.flac");
    let id = lib.add_row(&garbage).await;
    assert!(lib.save_tags(id, &text(&garbage)).await.is_err());
    assert_eq!(lib.title_of(id).await, "Old title");
    assert_eq!(content(&garbage), "garbage.flac");
}

#[tokio::test]
async fn a_file_uri_names_the_same_track() {
    let lib = Library::new().await;
    let file = lib.add_tone("a song.flac");
    let id = lib.add_row(&file).await;
    let uri = audio_engine::uri::media_uri(&text(&file));
    assert!(uri.starts_with("file://"), "{uri}");

    lib.save_tags(id, &uri).await.unwrap();
    assert_eq!(
        read_track_metadata(&text(&file)).unwrap().title,
        "New title"
    );
    assert_eq!(lib.title_of(id).await, "New title");
}
