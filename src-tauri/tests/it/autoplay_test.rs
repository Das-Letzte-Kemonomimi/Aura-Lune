use auralune_desktop::commands::playback::PlaybackStatusDto;
use auralune_desktop::setup::autoplay::{
    AUTOPLAY_BATCH, AutoplayFiller, pick_autoplay_tracks, song_radio,
};
use domain::PlaybackState;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::ReplayGainConfig;
use dsp_api::DspEngine;
use storage::{Database, TrackRecord};

fn status(position_ms: u64, id: &str) -> PlaybackStatusDto {
    PlaybackStatusDto {
        state: PlaybackState::Playing,
        position_ms,
        duration_ms: Some(180_000),
        volume: 0.8,
        pitch_semitones: 0.0,
        tempo_ratio: 1.0,
        rate_ratio: 1.0,
        engine: DspEngine::Bypass,
        capabilities: DspEngine::Bypass.capabilities(),
        loop_mode: LoopMode::None,
        shuffle: false,
        stop_after_current: false,
        current_index: Some(0),
        shuffle_cursor: 0,
        queue_items_revision: 0,
        current_track: Some(QueueItem {
            id: id.to_string(),
            track_id: Some(1),
            uri: "/m/a.flac".to_string(),
            title: "A".to_string(),
            artist: "Artist".to_string(),
            album: None,
            duration_ms: 180_000,
        }),
        equalizer_enabled: false,
        equalizer_bands: [0.0; 10],
        parametric_eq_enabled: false,
        compressor_enabled: false,
        saturator_enabled: false,
        limiter_enabled: false,
        clip_detected: false,
        replaygain_config: ReplayGainConfig::default(),
        replaygain_status: (0.0, 0.0, false),
        live_stream_title: None,
        live_stream_cover_url: None,
        provider_cover_url: None,
        is_stems_active: false,
        active_stem_project_id: None,
        is_loading: false,
        processing_stages: Vec::new(),
        audio_path: Default::default(),
    }
}

#[test]
fn fills_once_near_the_end_and_again_after_seeking_back() {
    let mut filler = AutoplayFiller::default();
    assert!(!filler.should_fill(&status(100_000, "a"), None, true, || true));
    assert!(filler.should_fill(&status(165_000, "a"), None, true, || true));
    assert!(!filler.should_fill(&status(170_000, "a"), None, true, || true));

    assert!(!filler.should_fill(&status(10_000, "a"), None, true, || true));
    assert!(filler.should_fill(&status(165_000, "a"), None, true, || true));
    // Another last track fills too.
    assert!(filler.should_fill(&status(165_000, "b"), None, true, || true));
}

#[test]
fn a_fill_that_failed_is_tried_again() {
    let mut filler = AutoplayFiller::default();
    assert!(filler.should_fill(&status(165_000, "a"), None, true, || true));
    assert!(!filler.should_fill(&status(166_000, "a"), None, true, || true));

    filler.on_failure()();

    assert!(filler.should_fill(&status(167_000, "a"), None, true, || true));
    assert!(!filler.should_fill(&status(168_000, "a"), None, true, || true));
}

#[test]
fn skipped_trailing_silence_moves_the_fill_earlier() {
    let mut filler = AutoplayFiller::default();
    assert!(!filler.should_fill(&status(110_000, "a"), None, true, || true));
    assert!(filler.should_fill(&status(110_000, "a"), Some(120_000), true, || true));
}

#[test]
fn stays_off_when_autoplay_must_not_act() {
    let near_end = status(170_000, "a");
    let paused = PlaybackStatusDto {
        state: PlaybackState::Paused,
        ..near_end.clone()
    };
    let stopping = PlaybackStatusDto {
        stop_after_current: true,
        ..near_end.clone()
    };
    let mut stream = near_end.clone();
    if let Some(item) = stream.current_track.as_mut() {
        item.track_id = None;
    }

    let mut filler = AutoplayFiller::default();
    assert!(!filler.should_fill(&near_end, None, false, || true));
    assert!(!filler.should_fill(&near_end, None, true, || false));
    for blocked in [paused, stopping, stream] {
        assert!(!filler.should_fill(&blocked, None, true, || true));
    }
}

async fn add(db: &Database, name: &str, artist: &str) -> i64 {
    db.upsert_track(&TrackRecord {
        id: 0,
        path: format!("/m/{name}.flac"),
        title: name.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: None,
        track_no: None,
        duration_ms: 180_000,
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
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn picks_similar_tracks_first_then_fills_up_from_the_library() {
    let db = Database::new_in_memory().await.unwrap();
    let queued = add(&db, "queued", "Aiko").await;
    let similar = add(&db, "similar", "Aiko").await;
    for index in 0..6 {
        add(&db, &format!("other-{index}"), "Other").await;
    }

    let items = pick_autoplay_tracks(&db, &[queued], &[queued], 1_000_000, 7)
        .await
        .unwrap();

    let ids: Vec<i64> = items.iter().filter_map(|i| i.track_id).collect();
    assert_eq!(ids.len(), AUTOPLAY_BATCH);
    assert_eq!(ids[0], similar);
    assert!(!ids.contains(&queued));
    let mut unique = ids.clone();
    unique.sort_unstable();
    unique.dedup();
    assert_eq!(unique.len(), ids.len());
    assert!(items[0].id.starts_with(&format!("autoplay-{similar}-")));
}

#[tokio::test]
async fn picks_nothing_when_the_whole_library_is_queued() {
    let db = Database::new_in_memory().await.unwrap();
    let only = add(&db, "only", "Aiko").await;

    let items = pick_autoplay_tracks(&db, &[only], &[only], 1_000_000, 7)
        .await
        .unwrap();

    assert!(items.is_empty());
}

#[test]
fn fills_again_when_the_added_tracks_are_cleared_near_the_end() {
    let mut filler = AutoplayFiller::default();
    assert!(filler.should_fill(&status(165_000, "a"), None, true, || true));
    // The batch landed, so the track is no longer the last one.
    assert!(!filler.should_fill(&status(170_000, "a"), None, true, || false));
    // The user cleared the upcoming tracks again.
    assert!(filler.should_fill(&status(175_000, "a"), None, true, || true));
}

#[test]
fn a_cleared_queue_does_not_trigger_a_fill_until_songs_are_added_again() {
    use domain::queue::PlaybackQueue;

    let item = |id: &str, track_id: i64| QueueItem {
        id: id.to_string(),
        track_id: Some(track_id),
        uri: format!("/m/{id}.flac"),
        title: id.to_string(),
        artist: "Artist".to_string(),
        album: None,
        duration_ms: 180_000,
    };
    let mut queue = PlaybackQueue::default();
    queue.set_items(vec![item("a", 1), item("b", 2)], Some(1));
    queue.clear();

    let mut filler = AutoplayFiller::default();
    assert!(
        !filler.should_fill(&status(165_000, "b"), None, true, || queue.wants_autoplay()),
        "the user emptied the queue on purpose"
    );

    queue.add_item(item("c", 3));
    queue.select_index(0);
    assert!(filler.should_fill(&status(165_000, "c"), None, true, || queue.wants_autoplay()));
}

#[tokio::test]
async fn song_radio_does_not_look_like_a_radio_station() {
    let db = Database::new_in_memory().await.unwrap();
    let seed = add(&db, "seed", "Aiko").await;
    add(&db, "similar", "Aiko").await;

    let radio = song_radio(&db, seed, 1_000_000, 7).await.unwrap().unwrap();

    assert_eq!(radio.items.len(), 2);
    for item in &radio.items {
        assert!(!item.id.starts_with("radio-"), "{}", item.id);
        assert!(!item.is_radio_station());
    }
}
