//! Adding to the queue while something outside it plays: a radio station, a single file, or the
//! song that played when the queue was cleared.

use domain::queue::{PlaybackQueue, QueueItem};

fn item(n: i64) -> QueueItem {
    QueueItem {
        id: format!("q-{n}"),
        track_id: Some(n),
        uri: format!("file:///music/{n}.flac"),
        title: format!("Track {n}"),
        artist: "Artist".into(),
        album: None,
        duration_ms: 1000,
    }
}

fn current_id(queue: &PlaybackQueue) -> Option<&str> {
    queue.current_item().map(|item| item.id.as_str())
}

/// Track 0 plays outside a queue that holds `rows`.
fn playing_outside(rows: Vec<QueueItem>, shuffle: bool) -> PlaybackQueue {
    let mut queue = PlaybackQueue::default();
    queue.set_items(rows, None);
    queue.set_shuffle(shuffle);
    queue.set_active_item(item(0));
    queue
}

#[test]
fn an_added_song_waits_until_the_one_outside_the_queue_ends() {
    type Add = fn(&mut PlaybackQueue);
    let adds: [Add; 3] = [
        |q| q.add_item(item(5)),
        |q| q.add_next(item(5)),
        |q| q.extend(vec![item(5)]),
    ];
    for shuffle in [false, true] {
        for add in adds {
            let mut queue = playing_outside(Vec::new(), shuffle);
            add(&mut queue);

            assert_eq!(current_id(&queue), Some("q-0"));
            assert_eq!(queue.peek_next().map(|i| i.id.as_str()), Some("q-5"));
            assert_eq!(queue.next().map(|i| i.id.as_str()), Some("q-5"));
            assert!(queue.next().is_none());
        }
    }
}

#[test]
fn a_song_added_after_clearing_the_queue_plays_next() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item(1), item(2)], Some(1));
    queue.clear();

    queue.add_item(item(5));
    queue.add_item(item(6));

    assert_eq!(current_id(&queue), Some("q-2"));
    assert_eq!(queue.next().map(|i| i.id.as_str()), Some("q-5"));
    assert_eq!(queue.next().map(|i| i.id.as_str()), Some("q-6"));
}

#[test]
fn the_rows_already_there_all_still_play() {
    for shuffle in [false, true] {
        let mut queue = playing_outside(vec![item(1), item(2)], shuffle);
        queue.add_item(item(3));

        assert_eq!(current_id(&queue), Some("q-0"));
        let mut played: Vec<String> =
            std::iter::from_fn(|| queue.next().map(|i| i.id.clone())).collect();
        played.sort();
        assert_eq!(played, ["q-1", "q-2", "q-3"], "shuffle: {shuffle}");
    }
}

#[test]
fn play_next_goes_ahead_of_the_rows_already_there() {
    for shuffle in [false, true] {
        let mut queue = playing_outside(vec![item(1), item(2)], shuffle);
        queue.add_next(item(3));

        assert_eq!(current_id(&queue), Some("q-0"));
        assert_eq!(queue.next().map(|i| i.id.as_str()), Some("q-3"));
    }
}

#[test]
fn append_and_select_still_plays_the_picked_song() {
    let mut queue = playing_outside(vec![item(1)], false);

    let picked = queue.append_and_select(vec![item(3), item(4)], 1);

    assert_eq!(picked.map(|i| i.id.as_str()), Some("q-4"));
    assert_eq!(current_id(&queue), Some("q-4"));
}

#[test]
fn a_shuffled_queue_beside_a_stream_leaves_no_row_out() {
    let mut queue = playing_outside(vec![item(1), item(2), item(3)], true);

    assert_eq!(queue.peek_upcoming(5).len(), 3);
    let mut played: Vec<String> =
        std::iter::from_fn(|| queue.next().map(|i| i.id.clone())).collect();
    played.sort();
    assert_eq!(played, ["q-1", "q-2", "q-3"]);
}

#[test]
fn next_after_a_station_goes_on_from_the_shuffled_song_that_played_before_it() {
    let mut queue = PlaybackQueue::default();
    queue.set_items((1..=5).map(item).collect(), Some(0));
    queue.set_shuffle(true);
    let second = queue.items[queue.shuffle_order[1]].id.clone();

    queue.set_active_item(item(0));

    assert_eq!(queue.next().map(|i| i.id.as_str()), Some(second.as_str()));
}

#[test]
fn songs_added_to_a_restored_shuffled_queue_leave_every_song_to_play() {
    type Add = fn(&mut PlaybackQueue);
    let adds: [Add; 3] = [
        |q| q.add_item(item(9)),
        |q| q.add_next(item(9)),
        |q| q.extend(vec![item(9)]),
    ];
    for add in adds {
        // The order is random: one lucky order must not hide a skipped song.
        for _ in 0..20 {
            let mut queue = PlaybackQueue::default();
            queue.set_items((1..=8).map(item).collect(), None);
            queue.set_shuffle(true);

            add(&mut queue);

            let after_current = std::iter::from_fn(|| queue.next().map(|i| i.id.clone())).count();
            assert_eq!(after_current, 8);
        }
    }
}
