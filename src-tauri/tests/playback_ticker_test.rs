use auralune_desktop::commands::playback::PlaybackStatusDto;
use auralune_desktop::setup::playback_ticker::{
    EMIT_KEEPALIVE, Emit, TICK_PLAYING, choose_emit, playback_sample, progress_between,
};
use domain::PlaybackState;
use domain::output_path::AudioPathInfo;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::ReplayGainConfig;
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
        audio_path: AudioPathInfo::default(),
    }
}

#[test]
fn test_full_status_only_when_something_structural_changed() {
    let playing = sample_dto(PlaybackState::Playing, 5_000);
    let emit = |next: &PlaybackStatusDto| choose_emit(Some(&playing), next, TICK_PLAYING, false);

    assert_eq!(
        choose_emit(None, &playing, Duration::ZERO, false),
        Emit::Status
    );
    assert_eq!(emit(&playing.clone()), Emit::Nothing);

    let moved = PlaybackStatusDto {
        position_ms: 5_050,
        spectrum: vec![0.5; 32],
        ..playing.clone()
    };
    assert_eq!(emit(&moved), Emit::Progress);

    for changed in [
        PlaybackStatusDto {
            state: PlaybackState::Paused,
            ..moved.clone()
        },
        PlaybackStatusDto {
            volume: 0.7,
            ..moved.clone()
        },
        PlaybackStatusDto {
            queue_items_revision: 1,
            ..moved.clone()
        },
        PlaybackStatusDto {
            duration_ms: None,
            ..moved.clone()
        },
        // The next track can negotiate another output format.
        PlaybackStatusDto {
            audio_path: AudioPathInfo {
                output_sample_rate: Some(96_000),
                ..AudioPathInfo::default()
            },
            ..moved.clone()
        },
    ] {
        assert_eq!(emit(&changed), Emit::Status);
    }
    // Progress events do not count as the keepalive.
    assert_eq!(
        choose_emit(Some(&playing), &moved, EMIT_KEEPALIVE, false),
        Emit::Status
    );
}

#[test]
fn test_hidden_window_gets_one_full_status_a_second() {
    let before = sample_dto(PlaybackState::Paused, 5_000);
    let after = sample_dto(PlaybackState::Playing, 5_100);
    let emit = |since| choose_emit(Some(&before), &after, since, true);

    assert_eq!(
        choose_emit(None, &after, Duration::ZERO, true),
        Emit::Status
    );
    assert_eq!(emit(Duration::from_millis(500)), Emit::Nothing);
    assert_eq!(emit(EMIT_KEEPALIVE), Emit::Status);
}

#[test]
fn test_progress_carries_the_spectrum_only_when_it_changed() {
    let mut before = sample_dto(PlaybackState::Playing, 5_000);
    before.spectrum = vec![0.5; 2];
    let mut after = before.clone();
    after.position_ms = 5_050;

    fn json(prev: Option<&PlaybackStatusDto>, next: &PlaybackStatusDto) -> serde_json::Value {
        serde_json::to_value(progress_between(prev, next)).unwrap()
    }
    assert_eq!(
        json(Some(&before), &after),
        serde_json::json!({ "position_ms": 5_050, "duration_ms": 180_000 })
    );
    let mut louder = after.clone();
    louder.spectrum = vec![1.0; 2];
    assert_eq!(
        json(Some(&before), &louder)["spectrum"],
        serde_json::json!([1.0, 1.0])
    );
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
