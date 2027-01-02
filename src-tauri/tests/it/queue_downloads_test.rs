//! Queued YouTube songs that are in the library as downloads play from there.

use crate::session_restore_test::{dummy_track, temp_test_dir};
use audio_engine::AudioEngine;
use auralune_desktop::commands::duplicates::relink_queue;
use auralune_desktop::commands::queue::{single_to_play, swap_queued_downloads, with_downloads};
use auralune_desktop::setup::restore::restore_startup_state;
use auralune_desktop::setup::session::{SESSION_SETTING_KEY, SavedSessionState};
use domain::queue::{PlaybackQueue, QueueItem};
use std::collections::HashMap;
use std::path::PathBuf;
use storage::Database;

const STREAM: &str = "auralune-provider://youtube/track/vid";

struct Library {
    dir: PathBuf,
    db: Database,
}

impl Library {
    async fn new(tag: &str) -> Self {
        Self {
            dir: temp_test_dir(tag),
            db: Database::new_in_memory().await.unwrap(),
        }
    }

    /// A library track downloaded as `video_id`, whose file is there when `exists`.
    async fn download(&self, name: &str, video_id: &str, exists: bool) -> (i64, PathBuf) {
        let path = self.dir.join(name);
        if exists {
            std::fs::write(&path, b"audio").unwrap();
        }
        let id = self
            .db
            .upsert_track(&dummy_track(
                path.to_str().unwrap(),
                "Library title",
                "Library artist",
            ))
            .await
            .unwrap();
        self.db
            .add_track_origins(id, "youtube", "", &[video_id])
            .await
            .unwrap();
        (id, path)
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn stream(id: &str, uri: &str) -> QueueItem {
    QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: uri.to_string(),
        title: "Stream title".to_string(),
        artist: "Channel".to_string(),
        album: None,
        duration_ms: 1000,
    }
}

fn library_song(id: &str) -> QueueItem {
    QueueItem {
        track_id: Some(7),
        ..stream(id, "/music/song.opus")
    }
}

#[tokio::test]
async fn a_downloaded_song_is_queued_as_the_library_song() {
    let library = Library::new("queue_downloads_1").await;
    let (track, path) = library.download("song.opus", "vid", true).await;
    let not_downloaded = stream("b", "auralune-provider://youtube/track/other");
    let other_service = stream("c", "auralune-provider://navidrome/track/vid");

    let items = with_downloads(
        &library.db,
        vec![
            stream("a", STREAM),
            not_downloaded.clone(),
            other_service.clone(),
        ],
    )
    .await;

    assert_eq!(items[0].id, "a");
    assert_eq!(items[0].track_id, Some(track));
    assert_eq!(items[0].uri, path.to_str().unwrap());
    assert_eq!(items[0].title, "Library title");
    assert_eq!(items[1..], [not_downloaded, other_service]);
}

#[tokio::test]
async fn a_download_whose_file_is_gone_is_streamed() {
    let library = Library::new("queue_downloads_2").await;
    library.download("gone.opus", "vid", false).await;
    let items = with_downloads(&library.db, vec![stream("a", STREAM)]).await;
    assert_eq!(items, [stream("a", STREAM)]);

    // Another copy that is still there is used.
    let (track, _) = library.download("copy.opus", "vid", true).await;
    let items = with_downloads(&library.db, vec![stream("a", STREAM)]).await;
    assert_eq!(items[0].track_id, Some(track));
}

#[tokio::test]
async fn a_song_downloaded_while_it_waits_in_the_queue_is_swapped() {
    let library = Library::new("queue_downloads_3").await;
    let engine = AudioEngine::new().unwrap();
    engine.restore_queue(vec![stream("a", STREAM), stream("b", STREAM)], Some(0));
    assert!(!swap_queued_downloads(&library.db, &engine).await);

    let (track, _) = library.download("song.opus", "vid", true).await;
    assert!(swap_queued_downloads(&library.db, &engine).await);

    let ids: Vec<_> = engine.queue().items.iter().map(|i| i.track_id).collect();
    assert_eq!(ids, [None, Some(track)], "the current row is left alone");
}

#[tokio::test]
async fn a_saved_queue_and_session_come_back_with_the_downloads() {
    let library = Library::new("queue_downloads_4").await;
    let (track, path) = library.download("song.opus", "vid", true).await;
    let engine = AudioEngine::new().unwrap();
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![stream("a", STREAM), stream("b", STREAM)], Some(0));
    let session = SavedSessionState {
        version: Some(2),
        uri: Some(STREAM.to_string()),
        queue_item_id: Some("a".to_string()),
        position_ms: Some(400),
        duration_ms: Some(60_000),
        ..Default::default()
    };
    let settings = HashMap::from([(
        SESSION_SETTING_KEY.to_string(),
        serde_json::to_string(&session).unwrap(),
    )]);

    let restored = restore_startup_state(&library.db, &engine, &settings, Some(queue), None).await;

    let queue = engine.queue();
    let ids: Vec<_> = queue.items.iter().map(|i| i.track_id).collect();
    assert_eq!(ids, [Some(track), Some(track)]);
    assert_eq!(queue.current_index, Some(0));
    let item = restored.item.unwrap();
    assert_eq!((item.id.as_str(), item.track_id), ("a", Some(track)));
    assert_eq!(item.uri, path.to_str().unwrap());
    assert_eq!(engine.position().map(|p| p.as_millis()), Some(400));
}

#[tokio::test]
async fn a_song_played_alone_keeps_the_row_that_plays_it_as_a_stream() {
    let library = Library::new("queue_downloads_5").await;
    library.download("song.opus", "vid", true).await;
    let mut queue = PlaybackQueue::default();
    let other = "auralune-provider://youtube/track/other";
    queue.set_items(
        vec![stream("a", other), stream("b", STREAM), stream("c", other)],
        Some(1),
    );
    let clicked = stream("new", STREAM);
    let download = with_downloads(&library.db, vec![clicked.clone()])
        .await
        .remove(0);

    let item = single_to_play(&queue, clicked.clone(), download.clone());
    queue.set_active_item(item);
    assert_eq!(queue.current_index, Some(1));

    // Without such a row the library song is played.
    queue.set_items(vec![stream("a", other)], Some(0));
    let item = single_to_play(&queue, clicked, download.clone());
    assert_eq!(item, download);
}

#[test]
fn a_song_played_alone_keeps_the_place_of_a_playing_stream_that_left_the_queue() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(
        vec![stream("a", "/a"), stream("x", STREAM), stream("b", "/b")],
        Some(1),
    );
    queue.remove_item("x");

    let item = single_to_play(&queue, stream("new", STREAM), library_song("new"));
    queue.set_active_item(item);

    assert_eq!(queue.next().map(|item| item.id.as_str()), Some("b"));
}

#[test]
fn a_song_played_alone_keeps_the_row_that_plays_its_file() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(
        vec![stream("old", STREAM), stream("y", "/y"), library_song("x")],
        Some(2),
    );

    let item = single_to_play(&queue, stream("new", STREAM), library_song("new"));
    queue.set_active_item(item);

    assert_eq!(queue.current_index, Some(2));
}

#[tokio::test]
async fn queued_copies_follow_their_song_when_duplicates_are_merged() {
    let library = Library::new("queue_downloads_merged").await;
    let (kept, kept_path) = library.download("kept.opus", "kept", true).await;
    let (copy, copy_path) = library.download("copy.opus", "copy", true).await;
    let engine = AudioEngine::new().unwrap();
    let row = |id: &str, track, path: &PathBuf| QueueItem {
        track_id: Some(track),
        ..stream(id, path.to_str().unwrap())
    };
    engine.extend_queue(vec![
        row("a", copy, &copy_path),
        row("b", kept, &kept_path),
        stream("c", STREAM),
    ]);
    assert!(!relink_queue(&library.db, &engine).await.unwrap());

    let alias = copy_path.to_str().unwrap().to_string();
    library
        .db
        .merge_tracks(kept, &[copy], &[alias])
        .await
        .unwrap();
    assert!(relink_queue(&library.db, &engine).await.unwrap());

    let items = engine.with_queue(|queue| queue.items.clone());
    assert_eq!(
        items[0],
        row("a", kept, &copy_path),
        "still plays its own file"
    );
    assert_eq!(
        items[1..],
        [row("b", kept, &kept_path), stream("c", STREAM)]
    );
}
