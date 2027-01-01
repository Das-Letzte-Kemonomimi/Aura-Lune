//! Removing the playing item from the queue: the song keeps playing, and the queue carries on
//! from the place it left behind.

use domain::queue::{LoopMode, PlaybackQueue, QueueItem};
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

fn queue_playing(n: usize, playing: usize) -> PlaybackQueue {
    let mut q = PlaybackQueue::new();
    q.set_items(items(n), Some(playing));
    q
}

fn current_id(q: &PlaybackQueue) -> Option<String> {
    q.current_item().map(|i| i.id.clone())
}

fn ids(set: &[&str]) -> HashSet<String> {
    set.iter().map(ToString::to_string).collect()
}

#[test]
fn removed_playing_item_stays_the_current_item() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");

    assert_eq!(current_id(&q).as_deref(), Some("q-1"));
    assert_eq!(q.items.len(), 2);
    assert_eq!(q.current_index, None, "no queue row is playing");
}

#[test]
fn next_after_removing_the_playing_item_plays_the_item_that_took_its_place() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");

    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-2"));
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-2"));
    assert_eq!(q.current_index, Some(1));
    assert_eq!(q.vacated_slot, None);
}

#[test]
fn previous_after_removing_the_playing_item_plays_the_item_before_it() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");

    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-0"));
    assert_eq!(q.current_index, Some(0));
}

#[test]
fn removing_the_playing_last_item_ends_the_queue_but_keeps_the_song() {
    let mut q = queue_playing(3, 2);
    q.remove_item("q-2");

    assert_eq!(current_id(&q).as_deref(), Some("q-2"));
    assert!(q.is_at_end());
    assert!(q.next().is_none());
    assert_eq!(current_id(&q).as_deref(), Some("q-2"));
    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-1"));
}

#[test]
fn removing_the_playing_first_item_keeps_previous_on_the_song() {
    let mut q = queue_playing(3, 0);
    q.remove_item("q-0");

    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-0"));
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-1"));
}

#[test]
fn queue_mode_wraps_from_the_vacated_slot() {
    let mut q = queue_playing(3, 2);
    q.set_loop_mode(LoopMode::Queue);
    q.remove_item("q-2");

    assert!(!q.is_at_end());
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-0"));
}

#[test]
fn repeat_one_keeps_replaying_the_removed_song() {
    let mut q = queue_playing(3, 1);
    q.set_loop_mode(LoopMode::Track);
    q.remove_item("q-1");

    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-1"));
    assert_eq!(q.peek_next().map(|i| i.id.as_str()), Some("q-1"));
}

#[test]
fn peek_upcoming_and_recent_ids_follow_the_vacated_slot() {
    let mut q = queue_playing(4, 1);
    q.remove_item("q-1");

    let upcoming: Vec<_> = q.peek_upcoming(2).iter().map(|i| i.id.clone()).collect();
    assert_eq!(upcoming, ["q-2", "q-3"]);
    assert_eq!(q.recent_track_ids(5), [0, 1]);
}

#[test]
fn removing_other_items_keeps_the_vacated_slot_between_the_same_neighbours() {
    let mut q = queue_playing(5, 2);
    q.remove_item("q-2");
    q.remove_item("q-0"); // before the slot
    q.remove_item("q-4"); // after the slot

    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-1"));
    let mut q = queue_playing(5, 2);
    q.remove_item("q-2");
    q.remove_item("q-0");
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-3"));
}

#[test]
fn appending_after_the_playing_last_item_was_removed_plays_the_new_item_next() {
    let mut q = queue_playing(2, 1);
    q.remove_item("q-1");
    assert!(q.is_at_end());

    let mut extra = items(3).pop().unwrap();
    extra.id = "late".into();
    q.add_item(extra);

    assert!(!q.is_at_end());
    assert_eq!(current_id(&q).as_deref(), Some("q-1"));
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("late"));
}

#[test]
fn play_next_after_the_playing_item_was_removed_goes_into_the_vacated_slot() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");

    let mut extra = items(4).pop().unwrap();
    extra.id = "up-next".into();
    q.add_next(extra);

    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("up-next"));
}

#[test]
fn batch_removal_of_the_playing_item_keeps_it_playing_and_continues_after_it() {
    let mut q = queue_playing(6, 2);
    q.remove_items(&ids(&["q-0", "q-2", "q-4"]));

    assert_eq!(current_id(&q).as_deref(), Some("q-2"));
    assert_eq!(
        q.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
        ["q-1", "q-3", "q-5"]
    );
    assert_eq!(q.previous().map(|i| i.id.clone()).as_deref(), Some("q-1"));
    let mut q = queue_playing(6, 2);
    q.remove_items(&ids(&["q-0", "q-2", "q-4"]));
    assert_eq!(q.next().map(|i| i.id.clone()).as_deref(), Some("q-3"));
}

#[test]
fn batch_removal_that_empties_the_queue_keeps_the_playing_song() {
    let mut q = queue_playing(2, 0);
    q.remove_items(&ids(&["q-0", "q-1"]));

    assert_eq!(current_id(&q).as_deref(), Some("q-0"));
    assert!(q.items.is_empty());
    assert_eq!(q.vacated_slot, None);
}

#[test]
fn shuffle_continues_from_the_removed_songs_place_in_the_shuffle_order() {
    let mut q = queue_playing(8, 3);
    q.set_shuffle(true);
    q.next();
    q.next(); // cursor 2: the playing song sits between its shuffle neighbours
    let order = q.shuffle_order.clone();
    let playing = q.current_item().unwrap().id.clone();
    let expect_next = q.items[order[3]].id.clone();
    let expect_prev = q.items[order[1]].id.clone();

    q.remove_item(&playing);

    assert_eq!(current_id(&q).as_deref(), Some(playing.as_str()));
    assert_eq!(
        q.peek_next().map(|i| i.id.clone()),
        Some(expect_next.clone())
    );
    let mut forward = q.clone();
    assert_eq!(forward.next().map(|i| i.id.clone()), Some(expect_next));
    assert_eq!(q.previous().map(|i| i.id.clone()), Some(expect_prev));
}

#[test]
fn shuffle_batch_removal_of_the_playing_item_continues_in_shuffle_order() {
    let mut q = queue_playing(8, 3);
    q.set_shuffle(true);
    q.next();
    q.next();
    let order = q.shuffle_order.clone();
    let playing = q.current_item().unwrap().id.clone();
    let other = q.items[order[5]].id.clone(); // somewhere after, also removed
    let expect_next = q.items[order[3]].id.clone();

    q.remove_items(&ids(&[playing.as_str(), other.as_str()]));

    assert_eq!(current_id(&q).as_deref(), Some(playing.as_str()));
    assert_eq!(q.shuffle_order.len(), 6);
    assert_eq!(q.next().map(|i| i.id.clone()), Some(expect_next));
}

#[test]
fn shuffle_visits_every_remaining_item_once_after_the_playing_one_is_removed() {
    let mut q = queue_playing(6, 0);
    q.set_shuffle(true);
    let playing = q.current_item().unwrap().id.clone();
    q.remove_item(&playing);

    let mut seen = HashSet::new();
    while let Some(item) = q.next() {
        assert!(seen.insert(item.id.clone()), "no repeats");
    }
    assert_eq!(seen.len(), 5);
    assert!(!seen.contains(&playing));
}

#[test]
fn selecting_or_replacing_clears_the_vacated_slot() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");
    q.select_index(0);
    assert_eq!(q.vacated_slot, None);

    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");
    q.set_items(items(2), Some(0));
    assert_eq!(q.vacated_slot, None);
    assert_eq!(current_id(&q).as_deref(), Some("q-0"));
}

#[test]
fn the_vacated_slot_survives_a_json_round_trip_and_old_saves_still_load() {
    let mut q = queue_playing(3, 1);
    q.remove_item("q-1");
    let restored: PlaybackQueue =
        serde_json::from_str(&serde_json::to_string(&q).unwrap()).unwrap();
    assert_eq!(restored, q);

    let mut old: serde_json::Value = serde_json::to_value(queue_playing(2, 0)).unwrap();
    old.as_object_mut().unwrap().remove("vacated_slot");
    let loaded: PlaybackQueue = serde_json::from_value(old).unwrap();
    assert_eq!(loaded.vacated_slot, None);
}

#[test]
fn a_restored_vacated_slot_is_kept_when_the_session_reactivates_the_removed_song() {
    let mut q = queue_playing(3, 1);
    let playing = q.items[1].clone();
    q.remove_item("q-1");

    let mut restored = PlaybackQueue::new();
    restored.set_items(q.items.clone(), None);
    restored.restore_vacated_slot(q.vacated_slot);
    restored.set_active_item(playing);

    assert_eq!(current_id(&restored).as_deref(), Some("q-1"));
    assert_eq!(
        restored.next().map(|i| i.id.clone()).as_deref(),
        Some("q-2")
    );
}
