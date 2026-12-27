use auralune_desktop::commands::queue::new_queue_item_id;
use std::collections::HashSet;

#[test]
fn queue_item_ids_are_unique_in_a_tight_loop() {
    let ids: HashSet<String> = (0..1000).map(|_| new_queue_item_id("file")).collect();
    assert_eq!(ids.len(), 1000);
    assert!(ids.iter().all(|id| id.starts_with("file-")));
}

fn library_track() -> storage::TrackRecord {
    storage::TrackRecord {
        id: 42,
        path: "/music/a.flac".to_string(),
        title: "A".to_string(),
        artist: "Artist".to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(1),
        duration_ms: 1000,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 1,
        modified_time: 1,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        bpm: None,
        initial_key: None,
        replaygain_track_gain: None,
        replaygain_track_peak: None,
        rating: None,
        added_at: None,
        genre: None,
        tag_version: None,
        album_artist_tag: None,
        is_compilation: None,
        audio_md5: None,
        year: None,
        composer: None,
        source: None,
        source_url: None,
        cover_hash: None,
    }
}

#[test]
fn the_same_library_track_queued_twice_gets_two_distinct_ids() {
    use auralune_desktop::commands::queue::library_queue_item;

    let track = library_track();
    let first = library_queue_item(&track, Some("Album".to_string()));
    let second = library_queue_item(&track, Some("Album".to_string()));

    assert_ne!(first.id, second.id);
    assert!(first.id.starts_with("track-42-"));
    assert_eq!(first.track_id, Some(42));
    assert_eq!(first.uri, "/music/a.flac");
    assert_eq!(first.album.as_deref(), Some("Album"));
}
