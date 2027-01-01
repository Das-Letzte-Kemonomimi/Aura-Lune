use auralune_desktop::commands::playback::PlaybackStatusDto;
use auralune_desktop::setup::playback_ticker::{
    EMIT_BACKGROUND, EMIT_KEEPALIVE, Emit, EmitPace, EndWatcher, SinceEmit, TICK_IDLE,
    TICK_PLAYING, choose_emit, emit_pace, next_interval, playback_sample,
};
use auralune_desktop::setup::window_activity::WindowActivity;
use domain::PlaybackState;
use domain::listening::{EndReason, ListeningTracker};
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

fn since(elapsed: Duration) -> SinceEmit {
    SinceEmit {
        status: elapsed,
        any: elapsed,
    }
}

#[test]
fn test_full_status_only_when_something_structural_changed() {
    let playing = sample_dto(PlaybackState::Playing, 5_000);
    let emit = |next: &PlaybackStatusDto| {
        choose_emit(Some(&playing), next, since(TICK_PLAYING), EmitPace::Live)
    };

    assert_eq!(
        choose_emit(None, &playing, since(Duration::ZERO), EmitPace::Live),
        Emit::Status
    );
    assert_eq!(emit(&playing.clone()), Emit::Nothing);

    let moved = PlaybackStatusDto {
        position_ms: 5_050,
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
        choose_emit(
            Some(&playing),
            &moved,
            since(EMIT_KEEPALIVE),
            EmitPace::Live
        ),
        Emit::Status
    );
}

#[test]
fn test_hidden_window_gets_one_full_status_a_second() {
    let before = sample_dto(PlaybackState::Paused, 5_000);
    let after = sample_dto(PlaybackState::Playing, 5_100);
    let emit = |elapsed| choose_emit(Some(&before), &after, since(elapsed), EmitPace::Keepalive);

    assert_eq!(
        choose_emit(None, &after, since(Duration::ZERO), EmitPace::Keepalive),
        Emit::Status
    );
    assert_eq!(emit(Duration::from_millis(500)), Emit::Nothing);
    assert_eq!(emit(EMIT_KEEPALIVE), Emit::Status);
}

#[test]
fn test_background_window_gets_fewer_positions_but_changes_at_once() {
    let before = sample_dto(PlaybackState::Playing, 5_000);
    let moved = sample_dto(PlaybackState::Playing, 5_050);
    let paused = sample_dto(PlaybackState::Paused, 5_050);
    let emit = |next: &PlaybackStatusDto, elapsed| {
        choose_emit(Some(&before), next, since(elapsed), EmitPace::Relaxed)
    };

    assert_eq!(emit(&moved, TICK_PLAYING), Emit::Nothing);
    assert_eq!(emit(&moved, EMIT_BACKGROUND), Emit::Progress);
    assert_eq!(emit(&paused, TICK_PLAYING), Emit::Status);
}

#[test]
fn test_pace_follows_the_window_unless_the_page_needs_exact_positions() {
    use WindowActivity::{Active, Background, Hidden};
    let middle = sample_dto(PlaybackState::Playing, 90_000);
    assert_eq!(emit_pace(Active, &middle, false), EmitPace::Live);
    assert_eq!(emit_pace(Background, &middle, false), EmitPace::Relaxed);
    assert_eq!(emit_pace(Hidden, &middle, false), EmitPace::Keepalive);

    let ending = sample_dto(PlaybackState::Playing, 178_000);
    let stream = PlaybackStatusDto {
        duration_ms: None,
        ..middle.clone()
    };
    let paused = sample_dto(PlaybackState::Paused, 178_000);
    for activity in [Background, Hidden] {
        assert_eq!(emit_pace(activity, &middle, true), EmitPace::Live);
        assert_eq!(emit_pace(activity, &ending, false), EmitPace::Live);
        assert_ne!(emit_pace(activity, &stream, false), EmitPace::Live);
        assert_ne!(emit_pace(activity, &paused, true), EmitPace::Live);
    }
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

#[test]
fn a_stopped_status_that_is_loading_keeps_the_fast_tick() {
    let stopped = sample_dto(PlaybackState::Stopped, 0);
    assert_eq!(next_interval(&stopped), TICK_IDLE);
    let loading = PlaybackStatusDto {
        is_loading: true,
        ..stopped
    };
    assert_eq!(next_interval(&loading), TICK_PLAYING);
    assert_eq!(
        next_interval(&sample_dto(PlaybackState::Playing, 0)),
        TICK_PLAYING
    );
}

fn queue_track(id: &str, track_id: i64) -> QueueItem {
    QueueItem {
        id: id.into(),
        track_id: Some(track_id),
        uri: format!("/music/{id}.flac"),
        title: id.into(),
        artist: "Test".into(),
        album: None,
        duration_ms: 180_000,
    }
}

#[test]
fn a_loading_status_is_not_sampled_as_playing() {
    let loading = PlaybackStatusDto {
        is_loading: true,
        ..sample_dto(PlaybackState::Playing, 179_900)
    };
    assert!(!playback_sample(&loading, 0, 0, 0).playing);
}

/// The queue moves before the old source is gone, so a slow load shows the new track with the old
/// one's state and position for a while.
#[test]
fn a_slow_load_adds_no_play_for_the_track_that_loads() {
    let status = |id: &str, track_id, state, position_ms, is_loading| PlaybackStatusDto {
        current_track: Some(queue_track(id, track_id)),
        is_loading,
        ..sample_dto(state, position_ms)
    };
    let playing = PlaybackState::Playing;
    let mut ticks = vec![
        status("a", 1, playing, 179_800, false),
        status("a", 1, playing, 179_850, false),
        status("a", 1, playing, 179_900, false),
    ];
    ticks.extend((0..6).map(|_| status("b", 2, playing, 179_900, true)));
    ticks.push(status("b", 2, PlaybackState::Stopped, 0, true));
    ticks.extend((1..=3).map(|n| status("b", 2, playing, n * 50, false)));

    let mut tracker = ListeningTracker::new();
    let ended: Vec<_> = ticks
        .iter()
        .enumerate()
        .flat_map(|(n, status)| {
            tracker.on_sample(&playback_sample(status, n as u64 * 50, 1_700_000_000, 0))
        })
        .map(|update| (update.track_id, update.end.map(|end| end.reason)))
        .collect();

    assert_eq!(ended, [(1, Some(EndReason::Completed))]);
}

#[test]
fn the_end_of_playback_is_noticed_once() {
    let playing = sample_dto(PlaybackState::Playing, 5_000);
    let stopped = sample_dto(PlaybackState::Stopped, 0);
    let mut watch = EndWatcher::default();

    assert!(!watch.has_ended(&playing));
    assert!(!watch.has_ended(&stopped), "may be the gap between tracks");
    assert!(watch.has_ended(&stopped));
    assert!(!watch.has_ended(&stopped));
}

#[test]
fn loading_and_a_restored_track_are_not_the_end_of_playback() {
    let stopped = sample_dto(PlaybackState::Stopped, 0);
    let loading = PlaybackStatusDto {
        is_loading: true,
        ..stopped.clone()
    };
    let mut watch = EndWatcher::default();
    assert!((0..5).all(|_| !watch.has_ended(&stopped)), "never played");

    watch.has_ended(&sample_dto(PlaybackState::Playing, 5_000));
    let ticks = [&stopped, &loading, &loading, &stopped];
    assert!(ticks.iter().all(|status| !watch.has_ended(status)));
}
