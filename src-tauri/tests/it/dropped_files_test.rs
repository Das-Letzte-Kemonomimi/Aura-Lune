//! What files that are dropped, picked or opened show in the queue.

use crate::session_restore_test::{dummy_track, temp_test_dir};
use auralune_desktop::commands::library::describe_paths;
#[cfg(unix)]
use auralune_desktop::commands::library::{library_track, library_tracks_at};
use std::path::{Path, PathBuf};
use storage::Database;

struct Files {
    dir: PathBuf,
    db: Database,
}

impl Files {
    async fn new(tag: &str) -> Self {
        let dir = temp_test_dir(tag).canonicalize().unwrap();
        Self {
            dir: domain::paths::strip_verbatim_prefix(dir),
            db: Database::new_in_memory().await.unwrap(),
        }
    }

    /// A copy of the tagged fixture (title "Old", artist "First", album "Record").
    fn tagged(&self, name: &str) -> String {
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/tagged/tone.flac");
        let path = self.dir.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::copy(fixture, &path).unwrap();
        text(&path)
    }

    async fn in_library(&self, path: &str, title: &str) -> i64 {
        let track = dummy_track(path, title, "Library artist");
        self.db.upsert_track(&track).await.unwrap()
    }
}

impl Drop for Files {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(unix)]
#[tokio::test]
async fn a_library_song_is_found_through_a_linked_folder() {
    let files = Files::new("dropped_link").await;
    let first = files.tagged("real/first.flac");
    let second = files.tagged("real/second.flac");
    let first_id = files.in_library(&first, "Library first").await;
    let second_id = files.in_library(&second, "Library second").await;
    let link = files.dir.join("link");
    std::os::unix::fs::symlink(files.dir.join("real"), &link).unwrap();
    let stranger = files.tagged("stranger.flac");
    let given = [
        text(&link.join("second.flac")),
        stranger,
        first,
        text(&link.join("first.flac")),
    ];

    let found = library_tracks_at(&files.db, &given).await.unwrap();

    let ids: Vec<Option<i64>> = found
        .iter()
        .map(|entry| entry.as_ref().map(|found| found.track.id))
        .collect();
    assert_eq!(
        ids,
        [Some(second_id), None, Some(first_id), Some(first_id)],
        "one answer per path, in the order given"
    );
}

#[tokio::test]
async fn a_file_outside_the_library_shows_its_tags() {
    let files = Files::new("dropped_tags").await;
    let known = files.tagged("known.flac");
    let known_id = files.in_library(&known, "Library title").await;
    let stranger = files.tagged("01 whole file name.flac");

    let items = describe_paths(&files.db, &[stranger.clone(), known])
        .await
        .unwrap();

    assert_eq!(items.len(), 2);
    assert_eq!(items[0].title, "Old");
    assert_eq!(items[0].artist, "First");
    assert_eq!(items[0].album.as_deref(), Some("Record"));
    assert_eq!((items[0].track_id, &items[0].uri), (None, &stranger));
    assert_eq!(items[1].title, "Library title");
    assert_eq!(items[1].track_id, Some(known_id));
    assert_ne!(items[0].id, items[1].id);
}

#[tokio::test]
async fn a_file_without_tags_is_named_after_the_file() {
    let files = Files::new("dropped_untagged").await;
    let path = files.dir.join("Some Artist - Some Song.flac");
    std::fs::write(&path, b"not audio").unwrap();

    let items = describe_paths(&files.db, &[text(&path)]).await.unwrap();

    assert_eq!(items[0].title, "Some Song");
    assert_eq!(items[0].artist, "Some Artist");
}

#[tokio::test]
async fn only_audio_files_are_read_for_their_tags() {
    let files = Files::new("dropped_not_audio").await;
    let path = files.tagged("private.txt");

    let items = describe_paths(&files.db, &[path]).await.unwrap();

    assert_eq!(items[0].title, "private");
    assert_eq!(items[0].artist, "Local File");
}

#[tokio::test]
async fn a_file_address_shows_the_tags_of_its_file() {
    let files = Files::new("dropped_address").await;
    let path = files.tagged("with space.flac");
    let address = url::Url::from_file_path(&path).unwrap().to_string();

    let items = describe_paths(&files.db, &[address]).await.unwrap();

    assert_eq!(items[0].title, "Old");
}

/// Now Playing asks for the playing song like this, also for rows saved in the queue without an id.
#[cfg(unix)]
#[tokio::test]
async fn the_playing_song_is_found_through_a_linked_folder() {
    let files = Files::new("playing_link").await;
    let song = files.tagged("real/song.flac");
    let id = files.in_library(&song, "Library title").await;
    let link = files.dir.join("link");
    std::os::unix::fs::symlink(files.dir.join("real"), &link).unwrap();
    let linked = text(&link.join("song.flac"));
    let stranger = files.tagged("stranger.flac");

    let found = library_track(&files.db, None, Some(&linked)).await.unwrap();
    let unknown = library_track(&files.db, None, Some(&stranger)).await;

    assert_eq!(found.map(|track| track.id), Some(id));
    assert!(unknown.unwrap().is_none());
}
