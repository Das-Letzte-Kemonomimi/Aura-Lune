//! Undo for "Clear queue" and "Remove from queue": the rows come back without touching playback.

use domain::queue::{PlaybackQueue, QueueItem};
use std::collections::HashSet;

fn items(n: usize) -> Vec<QueueItem> {
    (0..n)
        .map(|i| QueueItem {
            id: format!("q-{i}"),
            track_id: Some(i as i64),
            uri: format!("file:///music/{i}.flac"),
            title: format!("Track {i}"),
            artist: "Artist".into(),
            album: None,
            duration_ms: 1000,
        })
        .collect()
}

fn current_id(q: &PlaybackQueue) -> Option<String> {
    q.current_item().map(|i| i.id.clone())
}

#[test]
fn undoing_clear_brings_the_rows_back_around_the_song_that_kept_playing() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(4), Some(2));
    let snapshot = q.items.clone();
    q.clear();
    assert!(q.items.is_empty());

    q.restore_items(snapshot.clone());

    assert_eq!(q.items, snapshot);
    assert_eq!(
        q.current_index,
        Some(2),
        "the playing song has its row again"
    );
    assert_eq!(current_id(&q).as_deref(), Some("q-2"));
    assert!(
        !q.cleared_by_user,
        "Autoplay may extend the restored queue again"
    );
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-3"));
}

#[test]
fn undoing_the_removal_of_the_playing_song_puts_its_row_back() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(4), Some(1));
    let snapshot = q.items.clone();
    q.remove_item("q-1");
    assert_eq!(q.current_index, None);

    q.restore_items(snapshot);

    assert_eq!(q.current_index, Some(1));
    assert_eq!(q.vacated_slot, None);
    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-0"));
}

#[test]
fn undoing_a_batch_removal_keeps_the_song_that_is_playing_now() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(5), Some(0));
    let snapshot = q.items.clone();
    let ids: HashSet<String> = ["q-1".to_string(), "q-2".to_string()].into();
    q.remove_items(&ids);
    q.next(); // the song that took the place starts: now q-3

    q.restore_items(snapshot);

    assert_eq!(current_id(&q).as_deref(), Some("q-3"));
    assert_eq!(q.current_index, Some(3));
    assert_eq!(q.items.len(), 5);
}

#[test]
fn a_song_that_is_not_among_the_restored_rows_plays_on_beside_the_queue() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(3), Some(0));
    let snapshot = q.items.clone();
    q.clear();
    let mut stranger = items(1).remove(0);
    stranger.id = "radio-1".into();
    q.set_active_item(stranger);

    q.restore_items(snapshot);

    assert_eq!(q.current_index, None);
    assert_eq!(current_id(&q).as_deref(), Some("radio-1"));
    assert_eq!(q.items.len(), 3);
}

#[test]
fn under_shuffle_the_restored_order_covers_every_row_and_starts_at_the_playing_one() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(6), Some(3));
    q.set_shuffle(true);
    let snapshot = q.items.clone();
    q.clear();

    q.restore_items(snapshot);

    assert_eq!(q.shuffle_order.len(), 6);
    let unique: HashSet<_> = q.shuffle_order.iter().copied().collect();
    assert_eq!(unique.len(), 6);
    assert_eq!(q.shuffle_order[q.shuffle_cursor], 3);
}

#[test]
fn restoring_bumps_the_revision_so_the_ui_reloads() {
    let mut q = PlaybackQueue::default();
    q.set_items(items(2), Some(0));
    let before = q.items_revision;
    q.restore_items(items(2));
    assert_ne!(q.items_revision, before);
}
