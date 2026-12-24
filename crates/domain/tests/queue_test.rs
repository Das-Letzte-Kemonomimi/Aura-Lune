use domain::queue::{LoopMode, PlaybackQueue, QueueCleanupAction, QueueItem};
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

fn shuffled_queue(n: usize, start: usize) -> PlaybackQueue {
    let mut q = PlaybackQueue::new();
    q.set_items(items(n), Some(start));
    q.set_shuffle(true);
    q
}

#[test]
fn test_shuffle_order_is_a_permutation_starting_at_current() {
    let q = shuffled_queue(50, 7);
    assert_eq!(q.shuffle_order.len(), 50);
    let unique: HashSet<_> = q.shuffle_order.iter().copied().collect();
    assert_eq!(unique.len(), 50, "Every track exactly once");
    assert_eq!(q.shuffle_order[0], 7, "The current track starts the order");
    assert_eq!(q.shuffle_cursor, 0);
}

#[test]
fn test_shuffle_differs_between_queues_of_same_length() {
    // The seed used to depend only on the queue length, so every 20-item queue
    // had the same order. With 20! permutations, 5 identical results are impossible.
    let orders: HashSet<Vec<usize>> = (0..5)
        .map(|_| shuffled_queue(20, 0).shuffle_order)
        .collect();
    assert!(orders.len() > 1, "The shuffle order must change");
}

#[test]
fn test_shuffle_next_visits_every_track_once_then_stops() {
    let mut q = shuffled_queue(10, 3);
    let mut seen = vec![q.current_item().unwrap().id.clone()];
    while let Some(item) = q.next() {
        seen.push(item.id.clone());
    }
    let unique: HashSet<_> = seen.iter().collect();
    assert_eq!(seen.len(), 10);
    assert_eq!(unique.len(), 10);
}

#[test]
fn test_shuffle_previous_walks_back_through_history() {
    let mut q = shuffled_queue(10, 0);
    let first = q.current_item().unwrap().id.clone();
    let second = q.next().unwrap().id.clone();
    let _third = q.next().unwrap().id.clone();
    assert_eq!(q.previous().unwrap().id, second);
    assert_eq!(q.previous().unwrap().id, first);
}

#[test]
fn test_shuffle_loop_queue_wraps_around() {
    let mut q = shuffled_queue(3, 0);
    q.set_loop_mode(LoopMode::Queue);
    for _ in 0..10 {
        assert!(q.next().is_some(), "Loop Queue never ends the queue");
    }
}

#[test]
fn test_mutations_under_shuffle_keep_current_item() {
    let mut q = shuffled_queue(10, 4);
    q.next();
    let current = q.current_item().unwrap().id.clone();

    q.add_item(items(11).pop().unwrap());
    assert_eq!(q.current_item().unwrap().id, current, "add_item");

    let mut extra = items(12).pop().unwrap();
    extra.id = "next-up".into();
    q.add_next(extra);
    assert_eq!(q.current_item().unwrap().id, current, "add_next");

    let removable = q.items.iter().find(|i| i.id != current).unwrap().id.clone();
    q.remove_item(&removable);
    assert_eq!(q.current_item().unwrap().id, current, "remove_item");

    let cur_idx = q.current_index.unwrap();
    q.move_item(cur_idx, 0);
    assert_eq!(q.current_item().unwrap().id, current, "move_item");

    // After every change the shuffle order still covers every track and starts with the current one.
    assert_eq!(q.shuffle_order.len(), q.items.len());
    assert_eq!(q.shuffle_order[q.shuffle_cursor], q.current_index.unwrap());
}

#[test]
fn test_add_next_inserts_after_current_in_sequential_mode() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(3), Some(1));
    let mut extra = items(4).pop().unwrap();
    extra.id = "next-up".into();
    q.add_next(extra);
    assert_eq!(q.next().unwrap().id, "next-up");
}

#[test]
fn test_set_items_with_start_index_drops_stale_active_stream() {
    let mut q = PlaybackQueue::new();
    // Radio does not belong to the queue: it is set as the active stream.
    q.set_active_item(QueueItem {
        id: "radio-1".into(),
        track_id: None,
        uri: "http://stream.radio.fm/live".into(),
        title: "Anime FM".into(),
        artist: "Anime FM".into(),
        album: None,
        duration_ms: 0,
    });
    assert_eq!(q.current_item().map(|i| i.id.as_str()), Some("radio-1"));

    q.set_items(items(3), Some(1));
    assert_eq!(q.current_item().map(|i| i.id.as_str()), Some("q-1"));

    // After the index is cleared, radio must not "come back" as the current track.
    q.current_index = None;
    assert!(q.current_item().is_none());
}

#[test]
fn set_active_item_keeps_queue_entry_and_shuffle_position() {
    let mk = |id: &str, track: i64| QueueItem {
        id: id.to_string(),
        track_id: Some(track),
        uri: format!("file:///{track}.flac"),
        title: format!("Song {track}"),
        artist: "A".into(),
        album: None,
        duration_ms: 1000,
    };
    let mut q = PlaybackQueue::new();
    q.set_items((1..=6).map(|n| mk(&format!("q{n}"), n)).collect(), Some(0));
    q.set_shuffle(true);

    // Stem studio re-announces the playing track under a different id.
    let playing = q.current_item().unwrap().clone();
    let mut announced = playing.clone();
    announced.id = "stem-project-9".into();
    announced.title = "Updated Song 1".into();
    announced.artist = "Updated Artist".into();
    q.set_active_item(announced);

    assert_eq!(q.current_item().unwrap().id, playing.id);
    assert_eq!(q.current_item().unwrap().title, "Updated Song 1");
    assert_eq!(q.current_item().unwrap().artist, "Updated Artist");
    assert_eq!(q.shuffle_order[q.shuffle_cursor], q.current_index.unwrap());

    // Next must advance to the following shuffled track, not skip or restart.
    let expected = q.shuffle_order[q.shuffle_cursor + 1];
    q.next();
    assert_eq!(q.current_index, Some(expected));
}

#[test]
fn test_extend_appends_items_and_builds_shuffle_order_once() {
    let mk = |id: &str| QueueItem {
        id: id.into(),
        track_id: None,
        uri: format!("file:///{id}.flac"),
        title: id.into(),
        artist: "Artist".into(),
        album: None,
        duration_ms: 1000,
    };
    let mut q = PlaybackQueue::new();
    q.extend(Vec::new());
    assert!(q.items.is_empty());
    assert_eq!(q.current_index, None);

    q.set_shuffle(true);
    q.extend((1..=5).map(|i| mk(&format!("t{i}"))));
    assert_eq!(q.items.len(), 5);
    assert_eq!(q.current_index, Some(0));
    assert_eq!(q.shuffle_order.len(), 5);
    assert_eq!(q.shuffle_order[0], 0);
}

#[test]
fn test_lazy_shuffle_order_stays_empty_when_shuffle_disabled() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(10), Some(0));
    assert!(q.shuffle_order.is_empty());

    let rev_before = q.items_revision;
    q.add_item(items(11).pop().unwrap());
    assert!(q.shuffle_order.is_empty());
    assert_eq!(q.items_revision, rev_before + 1);

    q.move_item(0, 5);
    assert!(q.shuffle_order.is_empty());
    q.remove_item("q-2");
    assert!(q.shuffle_order.is_empty());
}

#[test]
fn test_add_next_under_shuffle_places_item_immediately_next() {
    let mut q = shuffled_queue(6, 2);
    let mut next_item = items(7).pop().unwrap();
    next_item.id = "play-next-id".into();
    q.add_next(next_item);

    let next_played = q.next().expect("next track");
    assert_eq!(next_played.id, "play-next-id");
}

#[test]
fn test_batch_remove_items_updates_current_index_and_shuffle() {
    let mut q = shuffled_queue(6, 2); // current is q-2
    let remove_set: HashSet<String> = ["q-0".into(), "q-2".into(), "q-4".into()]
        .into_iter()
        .collect();
    let removed = q.remove_items(&remove_set);
    assert_eq!(removed, 3);
    assert_eq!(
        q.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
        vec!["q-1", "q-3", "q-5"]
    );
    // q-2 was removed while playing: it keeps playing outside the rows, and the shuffle order
    // stays a permutation of the three remaining rows.
    assert_eq!(q.current_index, None);
    assert_eq!(q.current_item().map(|i| i.id.as_str()), Some("q-2"));
    assert_eq!(q.shuffle_order.len(), 3);
    let unique: HashSet<_> = q.shuffle_order.iter().copied().collect();
    assert_eq!(unique.len(), 3);
}

#[test]
fn test_move_items_moves_block_preserving_order_and_current_track() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(5), Some(2)); // current is q-2
    // Move [0, 3] right after current (slot 3 -> after index 2)
    assert!(q.move_items(&[0, 3], 3));
    let ids: Vec<&str> = q.items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, vec!["q-1", "q-2", "q-0", "q-3", "q-4"]);
    assert_eq!(q.current_item().unwrap().id, "q-2");
    assert_eq!(q.current_index, Some(1));

    // Move [2, 3] to top (slot 0)
    assert!(q.move_items(&[2, 3], 0));
    let ids: Vec<&str> = q.items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, vec!["q-0", "q-3", "q-1", "q-2", "q-4"]);
    assert_eq!(q.current_index, Some(3));
}

#[test]
fn test_cleanup_actions_remove_played_clear_upcoming_deduplicate_and_shuffle_upcoming() {
    let mut q = PlaybackQueue::new();
    let mut dup_list = items(5);
    dup_list[0].track_id = Some(99);
    dup_list[0].uri = "file:///dup.flac".into();
    dup_list[3].track_id = Some(99);
    dup_list[3].uri = "file:///dup.flac".into();
    q.set_items(dup_list, Some(3)); // current is the duplicate at index 3

    // Deduplicate preserves the currently playing index 3 and drops index 0
    let deduped = q.cleanup(QueueCleanupAction::Deduplicate);
    assert_eq!(deduped, 1);
    assert_eq!(q.current_item().unwrap().id, "q-3");
    assert_eq!(q.current_index, Some(2));

    // RemovePlayed drops 0..2 and leaves current at 0
    let removed_played = q.cleanup(QueueCleanupAction::RemovePlayed);
    assert_eq!(removed_played, 2);
    assert_eq!(q.current_index, Some(0));
    assert_eq!(q.items.len(), 2); // q-3, q-4

    // Add more upcoming, test ShuffleUpcoming & ClearUpcoming
    q.extend(items(8).into_iter().skip(5));
    assert_eq!(q.items.len(), 5);
    q.cleanup(QueueCleanupAction::ShuffleUpcoming);
    assert_eq!(q.current_index, Some(0));
    assert_eq!(q.items[0].id, "q-3");

    let cleared_upcoming = q.cleanup(QueueCleanupAction::ClearUpcoming);
    assert_eq!(cleared_upcoming, 4);
    assert_eq!(q.items.len(), 1);
    assert_eq!(q.current_index, Some(0));
}

#[test]
fn test_move_shuffle_items_reorders_shuffle_order_and_aligns_cursor() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(5), Some(1));
    assert!(!q.move_shuffle_items(&[0], 3));

    q.set_shuffle(true);
    q.shuffle_order = vec![1, 3, 0, 4, 2];
    q.select_index(3);
    assert_eq!(q.shuffle_cursor, 1);

    // Move shuffle positions [4, 0] to slot 2 (right after cursor 1)
    assert!(q.move_shuffle_items(&[4, 0], 2));
    assert_eq!(q.shuffle_order, vec![3, 1, 2, 0, 4]);
    assert_eq!(q.current_index, Some(3));
    assert_eq!(q.shuffle_cursor, 0);
}

#[test]
fn test_peek_next_matches_next_without_mutating_state() {
    let mut empty = PlaybackQueue::new();
    assert!(empty.peek_next().is_none());
    assert!(empty.next().is_none());

    let mut q = PlaybackQueue::new();
    q.set_items(items(3), Some(1));
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-2"));
    assert_eq!(q.current_index, Some(1));
    assert_eq!(q.next().map(|i| i.id.as_str()), Some("q-2"));

    // End of sequential queue without loop
    assert!(q.peek_next().is_none());

    // Wrap around with LoopMode::Queue
    q.set_loop_mode(LoopMode::Queue);
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-0"));
    assert_eq!(q.current_index, Some(2));

    // LoopMode::Track peeks at current item without advancing
    q.set_loop_mode(LoopMode::Track);
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-2"));

    // Shuffle mode peeks at next shuffle slot without incrementing shuffle_cursor
    let mut sq = shuffled_queue(4, 0);
    let expected = sq.items[sq.shuffle_order[1]].id.clone();
    assert_eq!(
        sq.peek_next().map(|i| i.id.as_str()),
        Some(expected.as_str())
    );
    assert_eq!(sq.shuffle_cursor, 0);
    assert_eq!(sq.next().map(|i| i.id.as_str()), Some(expected.as_str()));
}

#[test]
fn test_peek_upcoming_returns_distinct_lookahead_across_modes() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(4), Some(1));
    let ids: Vec<&str> = q
        .peek_upcoming(2)
        .into_iter()
        .map(|i| i.id.as_str())
        .collect();
    assert_eq!(ids, vec!["q-2", "q-3"]);

    // Near end without loop returns only remaining track
    q.select_index(2);
    let tail_ids: Vec<&str> = q
        .peek_upcoming(2)
        .into_iter()
        .map(|i| i.id.as_str())
        .collect();
    assert_eq!(tail_ids, vec!["q-3"]);

    // With LoopMode::Queue wraps cleanly around without duplicating current
    q.set_loop_mode(LoopMode::Queue);
    let wrap_ids: Vec<&str> = q
        .peek_upcoming(2)
        .into_iter()
        .map(|i| i.id.as_str())
        .collect();
    assert_eq!(wrap_ids, vec!["q-3", "q-0"]);

    // LoopMode::Track keeps only current track
    q.set_loop_mode(LoopMode::Track);
    let track_ids: Vec<&str> = q
        .peek_upcoming(2)
        .into_iter()
        .map(|i| i.id.as_str())
        .collect();
    assert_eq!(track_ids, vec!["q-2"]);

    // Shuffle mode peeks up to 2 upcoming slots from shuffle_cursor (0)
    let sq = shuffled_queue(5, 1);
    let expected: Vec<&str> = vec![
        sq.items[sq.shuffle_order[1]].id.as_str(),
        sq.items[sq.shuffle_order[2]].id.as_str(),
    ];
    let got: Vec<&str> = sq
        .peek_upcoming(2)
        .into_iter()
        .map(|i| i.id.as_str())
        .collect();
    assert_eq!(got, expected);
}

#[test]
fn set_active_item_clears_active_stream_and_preserves_duplicate_index() {
    let mk = |id: &str, track: i64| QueueItem {
        id: id.to_string(),
        track_id: Some(track),
        uri: format!("file:///{track}.flac"),
        title: format!("Song {track}"),
        artist: "A".into(),
        album: None,
        duration_ms: 1000,
    };

    let mut q = PlaybackQueue::new();
    // Duplicate track entries at index 0 and index 2, with index 2 active.
    q.set_items(
        vec![mk("copy-a", 10), mk("other", 20), mk("copy-b", 10)],
        Some(2),
    );

    // Re-announcing a matching URI/track_id must keep index 2 instead of jumping back to 0.
    let mut updated = mk("restored-id", 10);
    updated.title = "Updated Title".into();
    q.set_active_item(updated);
    assert_eq!(q.current_index, Some(2));
    assert_eq!(q.current_item().unwrap().id, "copy-b");
    assert_eq!(q.current_item().unwrap().title, "Updated Title");
    assert!(q.active_stream.is_none());

    // Even when `current_index` is cleared later, no stale `active_stream` resurfaces.
    q.current_index = None;
    assert!(q.current_item().is_none());

    // When `current_index` does not match, an explicit queue item `id` still selects index 2.
    q.select_index(1);
    let mut by_id = mk("copy-b", 10);
    by_id.title = "Exact Id".into();
    q.set_active_item(by_id);
    assert_eq!(q.current_index, Some(2));
    assert!(q.active_stream.is_none());
}

#[test]
fn restore_cursor_puts_back_the_playing_position_after_a_failed_switch() {
    let mut q = shuffled_queue(6, 2);
    q.next();
    let cursor = q.cursor();
    let playing = q.current_item().unwrap().id.clone();

    q.next();
    q.next();
    assert!(q.restore_cursor(&cursor));

    assert_eq!(q.current_item().unwrap().id, playing);
    assert_eq!(q.shuffle_order[q.shuffle_cursor], q.current_index.unwrap());
}

#[test]
fn restore_cursor_refuses_a_position_beyond_a_shrunk_queue() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(5), Some(4));
    let cursor = q.cursor();

    q.set_items(items(2), Some(0));

    assert!(!q.restore_cursor(&cursor));
    assert_eq!(q.current_index, Some(0));
}

fn new_items(n: usize) -> Vec<QueueItem> {
    let mut new = items(n);
    for item in &mut new {
        item.id = format!("new-{}", item.id);
    }
    new
}

#[test]
fn test_append_under_shuffle_keeps_history_and_the_order_of_what_was_upcoming() {
    let mut q = shuffled_queue(200, 3);
    for _ in 0..50 {
        q.next();
    }
    let before = q.shuffle_order.clone();
    let revision = q.items_revision;
    q.append_and_select(new_items(300), 10);

    assert_eq!(
        q.shuffle_order[..=50],
        before[..=50],
        "played tracks stay put"
    );
    let old: Vec<usize> = q
        .shuffle_order
        .iter()
        .copied()
        .filter(|&i| i < 200)
        .collect();
    assert_eq!(old, before, "existing entries keep their order");
    let unique: HashSet<_> = q.shuffle_order.iter().collect();
    assert_eq!(unique.len(), 500);
    let new_first: Vec<usize> = q
        .shuffle_order
        .iter()
        .copied()
        .filter(|&i| i >= 200)
        .collect();
    assert!(
        new_first.windows(2).any(|w| w[1] < w[0]),
        "the new tracks are shuffled too"
    );
    assert_eq!(q.current_index, Some(210));
    assert_eq!(q.shuffle_order[q.shuffle_cursor], 210);
    assert_ne!(q.items_revision, revision);
}

#[test]
fn test_appended_tracks_can_land_anywhere_after_the_current_one() {
    // The new track is equally likely in each of the 4 places after the current one.
    let mut places = [0usize; 5];
    for _ in 0..4_000 {
        let mut q = shuffled_queue(4, 0);
        q.append_and_select(new_items(1), 0);
        places[q.shuffle_cursor] += 1;
    }
    assert_eq!(places[0], 0, "never before what plays now");
    assert!(places[1..].iter().all(|&n| n > 800), "{places:?}");
}

#[test]
fn test_append_to_an_empty_shuffled_queue_starts_at_its_first_track() {
    let mut q = PlaybackQueue::new();
    q.set_shuffle(true);
    q.append_and_select(new_items(20), 0);
    assert_eq!(q.current_index, Some(0));
    assert_eq!(q.shuffle_order[q.shuffle_cursor], 0);
    assert_eq!(q.shuffle_order.len(), 20);
}

#[test]
fn test_large_append_under_shuffle_is_fast() {
    let mut q = shuffled_queue(50_000, 0);
    let started = std::time::Instant::now();
    q.append_and_select(new_items(50_000), 0);
    // One pass takes milliseconds even in a debug build; one insert per track takes minutes.
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

#[test]
fn only_items_without_a_library_track_are_radio_stations() {
    let item = |id: &str, track_id| QueueItem {
        id: id.into(),
        track_id,
        uri: "file:///a.flac".into(),
        title: String::new(),
        artist: String::new(),
        album: None,
        duration_ms: 0,
    };
    assert!(item("radio-17-0", None).is_radio_station());
    // Song radio: library tracks, also under the ids saved by older versions.
    assert!(!item("radio-42-17-0", Some(42)).is_radio_station());
    assert!(!item("song-radio-42-17-0", Some(42)).is_radio_station());
    assert!(!item("provider-17-0", None).is_radio_station());
}
