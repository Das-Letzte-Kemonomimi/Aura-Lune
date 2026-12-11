use auralune_desktop::commands::playback::PlaybackStatusDto;
use auralune_desktop::setup::playback_ticker::{
    playback_sample, should_emit, EMIT_KEEPALIVE, TICK_PLAYING,
};
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::ReplayGainConfig;
use domain::PlaybackState;
use dsp_api::DspEngine;
use std::time::Duration;

fn sample_dto(state: PlaybackState, position_ms: u64) -> PlaybackStatusDto {
    PlaybackStatusDto {
        state,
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
        current_index: None,
        shuffle_cursor: 0,
        queue_items_revision: 0,
        current_track: None,
        equalizer_enabled: false,
        equalizer_bands: [0.0; 10],
        parametric_eq_enabled: false,
        compressor_enabled: false,
        saturator_enabled: false,
        limiter_enabled: false,
        clip_detected: false,
        spectrum: Vec::new(),
        replaygain_config: ReplayGainConfig::default(),
        replaygain_status: (0.0, 0.0, false),
        live_stream_title: None,
        live_stream_cover_url: None,
        provider_cover_url: None,
        is_stems_active: false,
        active_stem_project_id: None,
        is_loading: false,
        processing_stages: Vec::new(),
    }
}

#[test]
fn test_should_emit_policy_visible_and_hidden() {
    let paused_a = sample_dto(PlaybackState::Paused, 5_000);
    let paused_same = sample_dto(PlaybackState::Paused, 5_000);
    let playing_next = sample_dto(PlaybackState::Playing, 5_100);

    // First emit always goes through.
    assert!(should_emit(
        None,
        &paused_a,
        Duration::from_millis(0),
        false
    ));
    assert!(should_emit(None, &paused_a, Duration::from_millis(0), true));

    // Unchanged visible status skips until the 1 s keepalive boundary.
    assert!(!should_emit(
        Some(&paused_a),
        &paused_same,
        Duration::from_millis(250),
        false
    ));
    assert!(should_emit(
        Some(&paused_a),
        &paused_same,
        EMIT_KEEPALIVE,
        false
    ));

    // Any visible change emits immediately.
    assert!(should_emit(
        Some(&paused_a),
        &playing_next,
        TICK_PLAYING,
        false
    ));

    // While hidden in tray, even changed frames wait for the 1 s cap.
    assert!(!should_emit(
        Some(&paused_a),
        &playing_next,
        Duration::from_millis(500),
        true
    ));
    assert!(should_emit(
        Some(&paused_a),
        &playing_next,
        EMIT_KEEPALIVE,
        true
    ));
}

#[test]
fn test_playback_sample_maps_status_fields() {
    let mut status = sample_dto(PlaybackState::Playing, 12_345);
    status.shuffle = true;
    status.loop_mode = LoopMode::Queue;
    status.tempo_ratio = 1.1;
    status.pitch_semitones = -2.0;
    status.parametric_eq_enabled = true;
    status.is_stems_active = true;
    status.current_track = Some(QueueItem {
        id: "track-9".into(),
        track_id: Some(9),
        uri: "/music/a.flac".into(),
        title: "A".into(),
        artist: "B".into(),
        album: None,
        duration_ms: 99_000,
    });

    let s = playback_sample(&status, 777, 1_700_000_000, -300);
    assert_eq!(s.now_ms, 777);
    assert_eq!(s.wall_secs, 1_700_000_000);
    assert_eq!(s.utc_offset_min, -300);
    assert_eq!(s.queue_item_id.as_deref(), Some("track-9"));
    assert_eq!(s.track_id, Some(9));
    assert_eq!(s.position_ms, 12_345);
    // The engine's duration wins over the queue item's.
    assert_eq!(s.duration_ms, 180_000);
    assert!(s.playing && s.shuffle && s.eq_enabled && s.stems_active);
    assert_eq!(s.loop_mode, LoopMode::Queue);
    assert_eq!(s.dsp_engine, "Bypass");
    assert!((s.tempo_ratio - 1.1).abs() < 1e-9);

    status.duration_ms = None;
    status.state = PlaybackState::Paused;
    let s = playback_sample(&status, 0, 0, 0);
    assert_eq!(s.duration_ms, 99_000);
    assert!(!s.playing);
}

#[test]
fn test_playback_sample_without_a_track_has_no_ids() {
    let status = sample_dto(PlaybackState::Stopped, 0);
    let s = playback_sample(&status, 0, 0, 0);
    assert!(s.queue_item_id.is_none() && s.track_id.is_none());
}

#[test]
fn prewarm_is_skipped_when_the_provider_cache_is_off() {
    use auralune_desktop::setup::playback_ticker::prewarm_wanted;

    let playing = sample_dto(PlaybackState::Playing, 10_000);
    assert!(prewarm_wanted(&playing, true));
    // With the cache off every resolve prunes all files but its own, so a pre-warm of the next
    // track would delete the file that is playing.
    assert!(!prewarm_wanted(&playing, false));
}

#[test]
fn prewarm_waits_for_steady_playback() {
    use auralune_desktop::setup::playback_ticker::prewarm_wanted;

    assert!(!prewarm_wanted(
        &sample_dto(PlaybackState::Playing, 500),
        true
    ));
    assert!(!prewarm_wanted(
        &sample_dto(PlaybackState::Paused, 10_000),
        true
    ));
    let loading = PlaybackStatusDto {
        is_loading: true,
        ..sample_dto(PlaybackState::Playing, 10_000)
    };
    assert!(!prewarm_wanted(&loading, true));
}
