//! Replacing waiting queue rows, for songs that were downloaded after they were queued.

use domain::queue::{PlaybackQueue, QueueItem};
use std::collections::HashMap;

fn item(id: &str, uri: &str, track_id: Option<i64>) -> QueueItem {
    QueueItem {
        id: id.to_string(),
        track_id,
        uri: uri.to_string(),
        title: format!("Title of {uri}"),
        artist: "Artist".to_string(),
        album: None,
        duration_ms: 1000,
    }
}

fn replacements() -> HashMap<String, QueueItem> {
    HashMap::from([(
        "stream".to_string(),
        item("track-7", "/music/song.opus", Some(7)),
    )])
}

#[test]
fn waiting_rows_are_replaced_and_keep_their_id_and_place() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(
        vec![
            item("a", "other", None),
            item("b", "stream", None),
            item("c", "stream", None),
        ],
        Some(0),
    );
    queue.set_shuffle(true);
    let order = queue.shuffle_order.clone();
    let revision = queue.items_revision;

    assert!(queue.replace_waiting_items(&replacements()));

    let song = |id| QueueItem {
        id: String::from(id),
        ..item("", "/music/song.opus", Some(7))
    };
    assert_eq!(
        queue.items,
        [item("a", "other", None), song("b"), song("c")]
    );
    assert_eq!(queue.shuffle_order, order);
    assert_ne!(queue.items_revision, revision);
}

#[test]
fn the_playing_row_stays_as_the_engine_loaded_it() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item("a", "stream", None)], Some(0));
    let revision = queue.items_revision;

    assert!(!queue.replace_waiting_items(&replacements()));

    assert_eq!(queue.items, [item("a", "stream", None)]);
    assert_eq!(queue.items_revision, revision);
}

#[test]
fn rows_of_merged_tracks_point_to_the_kept_one_and_still_play_the_same_file() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(
        vec![
            item("a", "/music/copy.flac", Some(2)),
            item("b", "/music/kept.flac", Some(1)),
            item("c", "stream", None),
        ],
        Some(0),
    );
    let revision = queue.items_revision;
    let tracks = ["/music/copy.flac", "/music/kept.flac", "stream"].map(|uri| (uri.to_string(), 1));
    let tracks = HashMap::from(tracks);

    assert!(queue.relink_tracks(&tracks));
    assert_eq!(
        queue.items,
        [
            item("a", "/music/copy.flac", Some(1)),
            item("b", "/music/kept.flac", Some(1)),
            item("c", "stream", None),
        ]
    );
    assert_ne!(queue.items_revision, revision);
    let revision = queue.items_revision;
    assert!(!queue.relink_tracks(&tracks));
    assert_eq!(queue.items_revision, revision);
}
