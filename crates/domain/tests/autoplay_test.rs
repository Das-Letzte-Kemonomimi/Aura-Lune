use domain::autoplay::{AutoplayCandidate, AutoplaySeed, CamelotKey, rank_candidates};
use domain::queue::{LoopMode, PlaybackQueue, QueueItem};

fn item(id: i64) -> QueueItem {
    QueueItem {
        id: format!("track-{id}"),
        track_id: Some(id),
        uri: format!("/music/{id}.flac"),
        title: format!("Track {id}"),
        artist: "Artist".to_string(),
        album: None,
        duration_ms: 180_000,
    }
}

fn queue(len: i64, current: usize) -> PlaybackQueue {
    let mut queue = PlaybackQueue::new();
    queue.set_items((1..=len).map(item).collect(), Some(current));
    queue
}

fn track(id: i64, artist: &str, genre: &str) -> AutoplayCandidate {
    AutoplayCandidate {
        id,
        artists: vec![artist.to_string()],
        genre: Some(genre.to_string()),
        ..AutoplayCandidate::default()
    }
}

#[test]
fn a_key_is_written_as_its_camelot_code() {
    for (name, code) in [
        ("A m", "8A"),
        ("C Maj", "8B"),
        ("F# minor", "11A"),
        ("12b", "12B"),
    ] {
        assert_eq!(CamelotKey::parse(name).unwrap().to_string(), code);
    }
}

#[test]
fn queue_is_at_end_only_on_the_last_track_without_repeat() {
    assert!(!PlaybackQueue::new().is_at_end());
    assert!(!queue(3, 1).is_at_end());

    let mut last = queue(3, 2);
    assert!(last.is_at_end());
    for mode in [LoopMode::Track, LoopMode::Queue] {
        last.set_loop_mode(mode);
        assert!(!last.is_at_end());
    }
}

#[test]
fn shuffled_queue_ends_with_the_shuffle_order() {
    let mut queue = queue(4, 0);
    queue.set_shuffle(true);
    for _ in 0..3 {
        assert!(!queue.is_at_end());
        queue.next();
    }
    assert!(queue.is_at_end());
    assert_eq!(queue.recent_track_ids(10).len(), 4);
}

#[test]
fn recent_track_ids_end_with_the_current_track() {
    assert_eq!(queue(5, 3).recent_track_ids(2), vec![3, 4]);
    assert!(PlaybackQueue::new().recent_track_ids(5).is_empty());
}

#[test]
fn batch_is_appended_only_while_the_same_track_is_last() {
    let mut changed = queue(2, 0);
    assert!(!changed.extend_if_at_end("track-1", vec![item(9)]));
    assert!(!changed.extend_if_at_end("track-2", vec![item(9)]));
    assert_eq!(changed.items.len(), 2);

    let mut last = queue(2, 1);
    assert!(last.extend_if_at_end("track-2", vec![item(8), item(9)]));
    assert_eq!(last.current_index, Some(1));
    assert_eq!(last.next().map(|i| i.id.as_str()), Some("track-8"));
}

#[test]
fn appending_in_shuffle_keeps_played_tracks_behind_the_cursor() {
    let mut queue = queue(3, 0);
    queue.set_shuffle(true);
    queue.next();
    queue.next();
    let current = queue.current_item().unwrap().id.clone();

    assert!(queue.extend_if_at_end(&current, vec![item(8), item(9)]));

    let mut upcoming = Vec::new();
    while let Some(next) = queue.next() {
        upcoming.push(next.track_id.unwrap());
    }
    upcoming.sort_unstable();
    assert_eq!(upcoming, vec![8, 9]);
}

#[test]
fn seed_skips_placeholders_and_splits_genres() {
    let seed = AutoplaySeed::from_tracks(&[
        track(1, "Unknown Artist", "Rock; Pop"),
        track(2, "Aiko", "Pop"),
    ]);
    assert_eq!(seed.artists, vec!["Aiko"]);
    assert_eq!(seed.genres, vec!["Rock", "Pop"]);
}

#[test]
fn any_shared_artist_of_a_collaboration_counts() {
    let duet = AutoplayCandidate {
        artists: vec!["Aiko".to_string(), "Miwa".to_string()],
        ..track(1, "", "Pop")
    };
    let seed = AutoplaySeed::from_tracks(std::slice::from_ref(&duet));
    assert_eq!(seed.artists, vec!["Aiko", "Miwa"]);

    let candidates = [
        track(10, "Other", "Pop"),
        AutoplayCandidate {
            artists: vec!["Guest".to_string(), "miwa".to_string()],
            ..track(11, "", "Pop")
        },
    ];
    assert_eq!(rank_candidates(&seed, &candidates, 2, 7), vec![11, 10]);
}

#[test]
fn same_artist_ranks_above_same_genre_and_unrelated() {
    let seed = AutoplaySeed::from_tracks(&[track(1, "Aiko", "Pop")]);
    let candidates = [
        track(10, "Other", "Jazz"),
        track(11, "Other", "Pop"),
        track(12, "aiko", "Pop"),
    ];
    assert_eq!(rank_candidates(&seed, &candidates, 3, 7), vec![12, 11, 10]);
}

#[test]
fn recently_skipped_tracks_drop_down() {
    let seed = AutoplaySeed::from_tracks(&[track(1, "Aiko", "Pop")]);
    let skipped = AutoplayCandidate {
        recently_skipped: true,
        ..track(10, "Aiko", "Pop")
    };
    let candidates = [skipped, track(11, "Aiko", "Pop")];
    assert_eq!(rank_candidates(&seed, &candidates, 2, 7), vec![11, 10]);
}

#[test]
fn one_album_gives_at_most_two_picks_while_others_exist() {
    let seed = AutoplaySeed::from_tracks(&[track(1, "Aiko", "Pop")]);
    let mut candidates: Vec<AutoplayCandidate> = (10..15)
        .map(|id| AutoplayCandidate {
            album_id: Some(1),
            ..track(id, "Aiko", "Pop")
        })
        .collect();
    candidates.extend((20..23).map(|id| track(id, "Other", "Jazz")));

    let picks = rank_candidates(&seed, &candidates, 5, 7);
    assert_eq!(picks.iter().filter(|id| **id < 20).count(), 2);

    // With nothing else to play, the cap yields to a full batch.
    assert_eq!(rank_candidates(&seed, &candidates[..5], 5, 7).len(), 5);
}

#[test]
fn picks_do_not_depend_on_input_order() {
    let seed = AutoplaySeed::default();
    let mut candidates: Vec<AutoplayCandidate> = (1..30).map(|id| track(id, "A", "Pop")).collect();
    let first = rank_candidates(&seed, &candidates, 5, 42);
    candidates.reverse();
    assert_eq!(rank_candidates(&seed, &candidates, 5, 42), first);
}

#[test]
fn camelot_keys_parse_from_codes_and_names() {
    let a_minor = CamelotKey::parse("8A").unwrap();
    for name in ["Am", "A m", "A min", "A minor"] {
        assert_eq!(CamelotKey::parse(name), Some(a_minor), "{name}");
    }
    assert_eq!(CamelotKey::parse("C Maj"), CamelotKey::parse("8B"));
    assert_eq!(CamelotKey::parse("Bb"), CamelotKey::parse("6B"));
    assert_eq!(CamelotKey::parse("F# m"), CamelotKey::parse("11A"));
    assert_eq!(CamelotKey::parse("13A"), None);
    assert_eq!(CamelotKey::parse("noise"), None);
    assert_eq!(CamelotKey::parse("8Ä"), None);

    assert!(a_minor.is_compatible(CamelotKey::parse("8B").unwrap()));
    assert!(a_minor.is_compatible(CamelotKey::parse("9A").unwrap()));
    assert!(!a_minor.is_compatible(CamelotKey::parse("9B").unwrap()));
    let twelve = CamelotKey::parse("12A").unwrap();
    assert!(twelve.is_compatible(CamelotKey::parse("1A").unwrap()));
}

#[test]
fn autoplay_continues_from_the_playing_track_after_everything_is_removed() {
    type Remove = fn(&mut PlaybackQueue);
    // "Clear queue" is not here: the user asked for an empty queue (see queue_cleared_test.rs).
    let removals: [Remove; 2] = [
        |q| {
            let ids = q.items.iter().map(|i| i.id.clone()).collect();
            q.remove_items(&ids);
        },
        |q| {
            while let Some(id) = q.items.first().map(|i| i.id.clone()) {
                q.remove_item(&id);
            }
        },
    ];
    for remove in removals {
        let mut queue = PlaybackQueue::default();
        queue.set_items(vec![item(1), item(2)], Some(0));
        remove(&mut queue);

        assert!(queue.items.is_empty());
        let playing = queue.current_item().expect("still playing").id.clone();
        assert!(queue.is_at_end());
        assert_eq!(queue.recent_track_ids(5).len(), 1);

        assert!(queue.extend_if_at_end(&playing, vec![item(7)]));
        assert_eq!(queue.current_item().map(|i| i.id.clone()), Some(playing));
        assert_eq!(queue.next().and_then(|i| i.track_id), Some(7));
    }
}
