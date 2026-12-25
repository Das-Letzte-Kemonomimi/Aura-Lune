//! Which queue row plays when the UI asks for one by its place and id.

use auralune_desktop::commands::queue::queue_row_to_play;
use domain::queue::QueueItem;

fn rows(ids: &[&str]) -> Vec<QueueItem> {
    ids.iter()
        .map(|id| QueueItem {
            id: id.to_string(),
            track_id: None,
            uri: format!("/music/{id}.flac"),
            title: id.to_string(),
            artist: String::new(),
            album: None,
            duration_ms: 0,
        })
        .collect()
}

#[test]
fn the_row_at_the_index_wins_when_its_id_matches() {
    // Queues saved by older versions can hold the same id twice.
    let queue = rows(&["same", "b", "same"]);

    assert_eq!(queue_row_to_play(&queue, 2, Some("same")), Some(2));
}

#[test]
fn a_moved_row_is_found_by_its_id() {
    let queue = rows(&["b", "c", "a"]);

    assert_eq!(queue_row_to_play(&queue, 0, Some("a")), Some(2));
    assert_eq!(queue_row_to_play(&queue, 9, Some("a")), Some(2));
}

#[test]
fn a_removed_row_is_not_replaced_by_its_neighbour() {
    let queue = rows(&["a", "c"]);

    assert_eq!(queue_row_to_play(&queue, 1, Some("b")), None);
}

#[test]
fn without_an_id_the_index_is_used() {
    let queue = rows(&["a", "b"]);

    assert_eq!(queue_row_to_play(&queue, 1, None), Some(1));
}
