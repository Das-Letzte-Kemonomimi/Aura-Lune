//! "Clear queue" is the user's wish for an empty queue: Autoplay must not refill it.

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

fn cleared_while_playing() -> (PlaybackQueue, String) {
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item(1), item(2)], Some(0));
    queue.clear();
    let playing = queue.current_item().expect("still playing").id.clone();
    (queue, playing)
}

#[test]
fn a_cleared_queue_refuses_autoplay_picks() {
    let (mut queue, playing) = cleared_while_playing();

    assert!(queue.is_at_end());
    assert!(!queue.wants_autoplay());
    assert!(!queue.extend_if_at_end(&playing, vec![item(7)]));
    assert!(queue.items.is_empty());
    assert_eq!(queue.current_item().map(|i| i.id.clone()), Some(playing));
    assert!(
        queue.next().is_none(),
        "the song plays to its end, then stops"
    );
}

#[test]
fn a_queue_that_is_not_cleared_still_wants_autoplay_at_its_end() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item(1)], Some(0));

    assert!(queue.wants_autoplay());
}

#[test]
fn removing_every_row_does_not_count_as_clearing() {
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item(1)], Some(0));
    queue.remove_item("q-1");

    assert!(queue.wants_autoplay());
}

#[test]
fn adding_songs_again_lets_autoplay_continue() {
    type Add = fn(&mut PlaybackQueue);
    let adds: [Add; 5] = [
        |q| q.add_item(item(5)),
        |q| q.add_next(item(5)),
        |q| q.extend(vec![item(5), item(6)]),
        |q| {
            q.append_and_select(vec![item(5)], 0);
        },
        |q| q.set_items(vec![item(5)], Some(0)),
    ];
    for add in adds {
        let (mut queue, _) = cleared_while_playing();
        add(&mut queue);

        assert!(!queue.cleared_by_user);
        // The last queued track is what plays at the end, so Autoplay may extend from it.
        let last = queue.items.last().expect("an added song").id.clone();
        queue.select_index(queue.items.len() - 1);
        assert!(queue.extend_if_at_end(&last, vec![item(9)]));
    }
}

#[test]
fn the_flag_survives_a_json_round_trip_and_old_saves_still_load() {
    let (queue, _) = cleared_while_playing();
    let restored: PlaybackQueue =
        serde_json::from_str(&serde_json::to_string(&queue).unwrap()).unwrap();
    assert_eq!(restored, queue);

    let mut old = serde_json::to_value(PlaybackQueue::default()).unwrap();
    old.as_object_mut().unwrap().remove("cleared_by_user");
    let loaded: PlaybackQueue = serde_json::from_value(old).unwrap();
    assert!(!loaded.cleared_by_user);
}
