//! Reordering the queue while a song plays: the playing song stays the playing one, and what
//! comes next is what the list now shows after it.

use domain::queue::{LoopMode, PlaybackQueue, QueueCleanupAction, QueueItem};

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

fn queue_playing(n: usize, playing: usize) -> PlaybackQueue {
    let mut q = PlaybackQueue::new();
    q.set_items(items(n), Some(playing));
    q
}

/// Five songs of which `q-2` was playing and has been removed: it plays on, between `q-1` and `q-3`.
fn queue_with_gap() -> PlaybackQueue {
    let mut q = queue_playing(5, 2);
    q.remove_item("q-2");
    assert_eq!(order(&q), ["q-0", "q-1", "q-3", "q-4"]);
    assert_eq!(q.vacated_slot, Some(2));
    q
}

fn order(q: &PlaybackQueue) -> Vec<&str> {
    q.items.iter().map(|i| i.id.as_str()).collect()
}

fn current_id(q: &PlaybackQueue) -> Option<&str> {
    q.current_item().map(|i| i.id.as_str())
}

fn next_id(q: &mut PlaybackQueue) -> Option<String> {
    q.next().map(|i| i.id.clone())
}

fn previous_id(q: &mut PlaybackQueue) -> Option<String> {
    q.previous().map(|i| i.id.clone())
}

/// The songs in the order shuffle will play them.
fn shuffle_play_order(q: &PlaybackQueue) -> Vec<String> {
    q.shuffle_order
        .iter()
        .map(|&i| q.items[i].id.clone())
        .collect()
}

#[test]
fn a_song_dragged_from_before_the_playing_one_to_after_it_plays_next() {
    let mut q = queue_playing(5, 2);

    assert!(q.move_item(0, 2));

    assert_eq!(order(&q), ["q-1", "q-2", "q-0", "q-3", "q-4"]);
    assert_eq!(q.current_index, Some(1));
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-0"));
}

#[test]
fn a_song_dragged_from_after_the_playing_one_to_before_it_was_played() {
    let mut q = queue_playing(5, 2);

    assert!(q.move_item(4, 2));

    assert_eq!(order(&q), ["q-0", "q-1", "q-4", "q-2", "q-3"]);
    assert_eq!(q.current_index, Some(3));
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-3"));
    assert_eq!(previous_id(&mut q).as_deref(), Some("q-4"));
}

#[test]
fn the_playing_song_is_followed_when_it_is_dragged_itself() {
    let mut q = queue_playing(5, 2);

    assert!(q.move_item(2, 4));

    assert_eq!(order(&q), ["q-0", "q-1", "q-3", "q-4", "q-2"]);
    assert_eq!(q.current_index, Some(4));
    assert_eq!(current_id(&q), Some("q-2"));
    // It is the last song now.
    assert!(q.is_at_end());
    assert_eq!(next_id(&mut q), None);
}

#[test]
fn a_move_on_one_side_of_the_playing_song_leaves_its_place() {
    let mut q = queue_playing(5, 2);

    assert!(q.move_item(0, 1));
    assert!(q.move_item(4, 3));

    assert_eq!(order(&q), ["q-1", "q-0", "q-2", "q-4", "q-3"]);
    assert_eq!(q.current_index, Some(2));
    assert_eq!(current_id(&q), Some("q-2"));
}

#[test]
fn a_move_outside_the_queue_changes_nothing() {
    let mut q = queue_playing(3, 1);
    let before = q.clone();

    assert!(!q.move_item(3, 0));
    assert!(!q.move_item(0, 3));
    assert!(!PlaybackQueue::new().move_item(0, 0));

    assert_eq!(q, before);
}

#[test]
fn a_song_dropped_where_it_was_tells_the_ui_nothing_changed() {
    let mut q = queue_playing(3, 1);
    let revision = q.items_revision;

    assert!(q.move_item(2, 2));

    assert_eq!(q.items_revision, revision);
    assert_eq!(order(&q), ["q-0", "q-1", "q-2"]);
}

#[test]
fn every_real_move_gives_the_ui_a_new_revision() {
    let mut q = queue_playing(4, 0);
    let revision = q.items_revision;

    q.move_item(3, 1);
    assert_ne!(q.items_revision, revision);
    let revision = q.items_revision;

    q.move_items(&[0, 1], 4);
    assert_ne!(q.items_revision, revision);
}

#[test]
fn the_gap_of_a_removed_playing_song_keeps_its_neighbours_when_a_song_moves_across_it() {
    // A played song goes to the end: `q-3` is still next, `q-1` still the one before.
    let mut q = queue_with_gap();
    assert!(q.move_item(0, 3));
    assert_eq!(order(&q), ["q-1", "q-3", "q-4", "q-0"]);
    assert_eq!(q.vacated_slot, Some(1));
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-3"));
    assert_eq!(previous_id(&mut q).as_deref(), Some("q-1"));

    // An upcoming song goes to the front: the same two neighbours again.
    let mut q = queue_with_gap();
    assert!(q.move_item(3, 0));
    assert_eq!(order(&q), ["q-4", "q-0", "q-1", "q-3"]);
    assert_eq!(q.vacated_slot, Some(3));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn a_song_dropped_into_the_gap_of_the_removed_playing_song_plays_next() {
    let mut q = queue_with_gap();

    assert!(q.move_item(3, 2));

    assert_eq!(order(&q), ["q-0", "q-1", "q-4", "q-3"]);
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-4"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn a_block_of_upcoming_songs_moved_to_the_front_keeps_the_gap_before_what_is_left() {
    let mut q = queue_with_gap();

    // `q-4` moves before everything; `q-3` is still the next song.
    assert!(q.move_items(&[3], 0));

    assert_eq!(order(&q), ["q-4", "q-0", "q-1", "q-3"]);
    assert_eq!(q.vacated_slot, Some(3));
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn a_played_song_moved_to_the_end_as_a_block_leaves_the_upcoming_songs_next() {
    let mut q = queue_with_gap();

    assert!(q.move_items(&[0], 4));

    assert_eq!(order(&q), ["q-1", "q-3", "q-4", "q-0"]);
    assert_eq!(q.vacated_slot, Some(1));
    assert_eq!(current_id(&q), Some("q-2"));
    let upcoming: Vec<&str> = q.peek_upcoming(5).iter().map(|i| i.id.as_str()).collect();
    assert_eq!(upcoming, ["q-3", "q-4", "q-0"]);
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn the_song_before_the_gap_moved_away_as_a_block_does_not_take_the_gap_with_it() {
    let mut q = queue_with_gap();

    // `q-1` sat right before the removed playing song; `q-3` is next all the same.
    assert!(q.move_items(&[1], 4));

    assert_eq!(order(&q), ["q-0", "q-3", "q-4", "q-1"]);
    assert_eq!(q.vacated_slot, Some(1));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn played_songs_moved_past_the_gap_as_a_block_become_upcoming_songs() {
    let mut q = queue_with_gap();

    assert!(q.move_items(&[0, 1], 4));

    assert_eq!(order(&q), ["q-3", "q-4", "q-0", "q-1"]);
    assert_eq!(q.vacated_slot, Some(0));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn a_block_dropped_into_the_gap_of_the_removed_playing_song_plays_next() {
    let mut q = queue_with_gap();

    // One played and one upcoming song, dropped between `q-1` and `q-3`.
    assert!(q.move_items(&[0, 3], 2));

    assert_eq!(order(&q), ["q-1", "q-0", "q-4", "q-3"]);
    assert_eq!(q.vacated_slot, Some(1));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-0"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-4"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn a_block_of_one_song_and_a_single_move_leave_the_gap_in_the_same_place() {
    for from in 0..4 {
        for to in 0..4 {
            if from == to {
                continue;
            }
            let mut single = queue_with_gap();
            assert!(single.move_item(from, to));

            // A block is dropped into a slot of the list as it is before the move.
            let insert_slot = if to > from { to + 1 } else { to };
            let mut block = queue_with_gap();
            assert!(block.move_items(&[from], insert_slot));

            assert_eq!(order(&block), order(&single), "move {from} -> {to}");
            assert_eq!(
                block.vacated_slot, single.vacated_slot,
                "move {from} -> {to}"
            );
            assert_eq!(
                block.peek_next().map(|i| i.id.as_str()),
                single.peek_next().map(|i| i.id.as_str()),
                "move {from} -> {to}"
            );
        }
    }
}

#[test]
fn a_played_song_moved_to_the_end_of_the_shuffle_order_leaves_the_upcoming_songs_next() {
    let mut q = queue_playing(5, 2);
    q.set_shuffle(true);
    q.shuffle_order = vec![0, 4, 2, 1, 3];
    q.select_index(2);
    q.remove_item("q-2");
    // Shuffle plays `q-0`, `q-4`, then the removed song, then `q-1`, `q-3`.
    assert_eq!(shuffle_play_order(&q), ["q-0", "q-4", "q-1", "q-3"]);
    assert_eq!(q.vacated_slot, Some(2));

    assert!(q.move_shuffle_items(&[0], 4));

    assert_eq!(shuffle_play_order(&q), ["q-4", "q-1", "q-3", "q-0"]);
    assert_eq!(q.vacated_slot, Some(1));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-1"));
}

#[test]
fn a_block_move_keeps_the_playing_song_and_the_songs_in_their_relative_order() {
    let mut q = queue_playing(6, 3);

    // The playing song is part of the block.
    assert!(q.move_items(&[5, 3, 1], 0));

    assert_eq!(order(&q), ["q-1", "q-3", "q-5", "q-0", "q-2", "q-4"]);
    assert_eq!(q.current_index, Some(1));
    assert_eq!(current_id(&q), Some("q-3"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-5"));
}

#[test]
fn a_block_move_that_names_nothing_movable_is_refused() {
    let mut q = queue_playing(3, 1);
    let before = q.clone();

    assert!(!q.move_items(&[], 0));
    assert!(!q.move_items(&[7, 9], 0));
    // Every song selected: there is nowhere to move them to.
    assert!(!q.move_items(&[0, 1, 2], 1));
    assert!(!PlaybackQueue::new().move_items(&[0], 0));

    assert_eq!(q, before);
}

#[test]
fn a_block_move_counts_a_song_named_twice_once_and_clamps_the_target() {
    let mut q = queue_playing(4, 0);

    assert!(q.move_items(&[1, 1, 9], 99));

    assert_eq!(order(&q), ["q-0", "q-2", "q-3", "q-1"]);
    assert_eq!(current_id(&q), Some("q-0"));
}

#[test]
fn reordering_the_list_while_shuffling_does_not_change_what_plays_when() {
    let mut q = queue_playing(8, 2);
    q.set_shuffle(true);
    q.next();
    q.next();
    let playing = current_id(&q).map(str::to_string);
    let play_order = shuffle_play_order(&q);
    let cursor = q.shuffle_cursor;

    assert!(q.move_items(&[0, 5, 7], 3));

    assert_eq!(current_id(&q).map(str::to_string), playing);
    assert_eq!(shuffle_play_order(&q), play_order);
    assert_eq!(q.shuffle_cursor, cursor);
    assert_eq!(q.shuffle_order[q.shuffle_cursor], q.current_index.unwrap());
    // The song after the playing one is the one shuffle had picked before the move.
    assert_eq!(next_id(&mut q), Some(play_order[cursor + 1].clone()));
}

#[test]
fn a_block_move_without_shuffle_leaves_no_stale_shuffle_order_behind() {
    let mut q = queue_playing(5, 1);
    q.set_shuffle(true);
    q.set_shuffle(false);

    assert!(q.move_items(&[4], 0));

    assert!(q.shuffle_order.is_empty());
    assert_eq!(q.shuffle_cursor, 0);
    // Turning shuffle on afterwards covers every song of the new list once.
    q.set_shuffle(true);
    let mut seen = q.shuffle_order.clone();
    seen.sort_unstable();
    assert_eq!(seen, [0, 1, 2, 3, 4]);
    assert_eq!(q.shuffle_order[q.shuffle_cursor], q.current_index.unwrap());
}

#[test]
fn play_next_fills_the_gap_of_the_removed_playing_song() {
    let mut q = queue_with_gap();
    let mut extra = items(1).remove(0);
    extra.id = "extra".into();

    q.add_next(extra);

    assert_eq!(order(&q), ["q-0", "q-1", "extra", "q-3", "q-4"]);
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("extra"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn play_next_while_shuffling_plays_right_after_the_removed_playing_song() {
    let mut q = queue_playing(6, 2);
    q.set_shuffle(true);
    q.remove_item("q-2");
    let mut extra = items(1).remove(0);
    extra.id = "extra".into();

    q.add_next(extra);

    assert_eq!(q.items.len(), 6);
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("extra"));
}

#[test]
fn repeat_queue_wraps_forwards_and_backwards_while_shuffling() {
    let mut q = queue_playing(4, 0);
    q.set_shuffle(true);
    q.set_loop_mode(LoopMode::Queue);
    let play_order = shuffle_play_order(&q);
    assert_eq!(current_id(&q), Some(play_order[0].as_str()));

    // Back from the first song of the order goes to its last one.
    assert_eq!(previous_id(&mut q), Some(play_order[3].clone()));
    assert_eq!(q.shuffle_cursor, 3);
    // And forward from the last one starts over.
    assert_eq!(
        q.peek_next().map(|i| i.id.clone()),
        Some(play_order[0].clone())
    );
    assert_eq!(next_id(&mut q), Some(play_order[0].clone()));
    assert_eq!(q.shuffle_cursor, 0);
}

#[test]
fn without_repeat_the_first_shuffled_song_has_nothing_before_it() {
    let mut q = queue_playing(4, 1);
    q.set_shuffle(true);

    assert_eq!(previous_id(&mut q).as_deref(), Some("q-1"));
    assert_eq!(q.shuffle_cursor, 0);
}

#[test]
fn repeat_queue_wraps_forwards_and_backwards_in_list_order() {
    let mut q = queue_playing(3, 0);
    q.set_loop_mode(LoopMode::Queue);

    assert_eq!(previous_id(&mut q).as_deref(), Some("q-2"));
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-0"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-0"));
}

#[test]
fn upcoming_songs_wrap_around_with_repeat_queue_and_list_each_song_once() {
    let mut q = queue_playing(3, 1);
    q.set_loop_mode(LoopMode::Queue);

    let upcoming: Vec<&str> = q.peek_upcoming(5).iter().map(|i| i.id.as_str()).collect();

    assert_eq!(upcoming, ["q-2", "q-0", "q-1"]);
}

#[test]
fn removing_played_songs_around_a_gap_keeps_the_upcoming_ones() {
    let mut q = queue_with_gap();

    assert_eq!(q.cleanup(QueueCleanupAction::RemovePlayed), 2);

    assert_eq!(order(&q), ["q-3", "q-4"]);
    assert_eq!(q.vacated_slot, Some(0));
    assert_eq!(current_id(&q), Some("q-2"));
    assert_eq!(next_id(&mut q).as_deref(), Some("q-3"));
}

#[test]
fn clearing_upcoming_songs_around_a_gap_keeps_the_played_ones() {
    let mut q = queue_with_gap();

    assert_eq!(q.cleanup(QueueCleanupAction::ClearUpcoming), 2);

    assert_eq!(order(&q), ["q-0", "q-1"]);
    assert_eq!(current_id(&q), Some("q-2"));
    // Nothing is left to play after the removed song.
    assert!(q.peek_next().is_none());
    assert_eq!(previous_id(&mut q).as_deref(), Some("q-1"));
}

#[test]
fn cleanups_with_nothing_to_do_report_zero_and_leave_the_revision() {
    // The first song plays: nothing was played yet.
    let mut q = queue_playing(3, 0);
    let revision = q.items_revision;
    assert_eq!(q.cleanup(QueueCleanupAction::RemovePlayed), 0);
    assert_eq!(q.items_revision, revision);

    // The last song plays: nothing is upcoming, and one song cannot be shuffled.
    let mut q = queue_playing(3, 2);
    let revision = q.items_revision;
    assert_eq!(q.cleanup(QueueCleanupAction::ClearUpcoming), 0);
    assert_eq!(q.cleanup(QueueCleanupAction::ShuffleUpcoming), 0);
    let mut q2 = queue_playing(3, 1);
    assert_eq!(q2.cleanup(QueueCleanupAction::ShuffleUpcoming), 0);
    assert_eq!(q.items_revision, revision);

    // An empty queue.
    let mut empty = PlaybackQueue::new();
    for action in [
        QueueCleanupAction::RemovePlayed,
        QueueCleanupAction::ClearUpcoming,
        QueueCleanupAction::Deduplicate,
        QueueCleanupAction::ShuffleUpcoming,
    ] {
        assert_eq!(empty.cleanup(action), 0);
    }
}

#[test]
fn clearing_upcoming_songs_before_anything_played_empties_the_queue() {
    let mut q = PlaybackQueue::new();
    q.set_items(items(3), None);

    assert_eq!(q.cleanup(QueueCleanupAction::ClearUpcoming), 3);

    assert!(q.items.is_empty());
    // The user emptied it: Autoplay must not fill it again.
    assert!(q.cleared_by_user);
    assert!(!q.wants_autoplay());
}

#[test]
fn shuffling_upcoming_songs_keeps_the_played_ones_and_the_playing_one_in_place() {
    let mut q = queue_playing(40, 3);

    assert_eq!(q.cleanup(QueueCleanupAction::ShuffleUpcoming), 36);

    assert_eq!(&order(&q)[..4], ["q-0", "q-1", "q-2", "q-3"]);
    assert_eq!(current_id(&q), Some("q-3"));
    let mut upcoming: Vec<usize> = q.items[4..]
        .iter()
        .map(|i| i.id[2..].parse().unwrap())
        .collect();
    assert_ne!(
        upcoming,
        (4..40).collect::<Vec<_>>(),
        "36 songs kept their order"
    );
    upcoming.sort_unstable();
    assert_eq!(upcoming, (4..40).collect::<Vec<_>>());
}

/// A shuffled queue of six songs that plays the third one of its order.
fn shuffled_queue_in_the_middle() -> PlaybackQueue {
    let mut q = queue_playing(6, 4);
    q.set_shuffle(true);
    q.shuffle_order = vec![4, 1, 5, 0, 3, 2];
    q.next();
    q.next();
    q
}

fn play_order(q: &PlaybackQueue) -> Vec<&str> {
    q.shuffle_order
        .iter()
        .map(|&i| q.items[i].id.as_str())
        .collect()
}

#[test]
fn cleanups_while_shuffling_follow_the_play_order_and_not_the_rows() {
    let mut q = shuffled_queue_in_the_middle();
    assert_eq!(q.cleanup(QueueCleanupAction::RemovePlayed), 2);
    assert_eq!(play_order(&q), ["q-5", "q-0", "q-3", "q-2"]);
    assert_eq!(current_id(&q), Some("q-5"));

    let mut q = shuffled_queue_in_the_middle();
    assert_eq!(q.cleanup(QueueCleanupAction::ClearUpcoming), 3);
    assert_eq!(play_order(&q), ["q-4", "q-1", "q-5"]);
    assert_eq!(current_id(&q), Some("q-5"));

    let mut q = shuffled_queue_in_the_middle();
    assert_eq!(q.cleanup(QueueCleanupAction::ShuffleUpcoming), 3);
    assert_eq!(play_order(&q)[..3], ["q-4", "q-1", "q-5"]);
}

#[test]
fn songs_added_while_shuffling_do_not_bring_the_played_ones_back() {
    let mut q = shuffled_queue_in_the_middle();

    q.extend(items(9).into_iter().skip(6));

    assert_eq!(play_order(&q)[..3], ["q-4", "q-1", "q-5"]);
    assert_eq!(q.peek_upcoming(20).len(), 6);
}
