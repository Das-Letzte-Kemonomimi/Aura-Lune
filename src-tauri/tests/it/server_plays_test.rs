//! Which playback ticks are reported to a self-hosted server as a play.

use auralune_desktop::setup::server_plays::{ServerPlay, ServerPlayWatch};
use domain::listening::PlaybackSample;
use domain::queue::LoopMode;

fn sample(second: u64, item: &str) -> PlaybackSample {
    PlaybackSample {
        now_ms: second * 1000,
        wall_secs: 1_000 + second as i64,
        utc_offset_min: 0,
        queue_item_id: Some(item.to_string()),
        track_id: None,
        position_ms: second * 1000,
        duration_ms: 200_000,
        playing: true,
        shuffle: false,
        loop_mode: LoopMode::None,
        dsp_engine: "bypass".to_string(),
        tempo_ratio: 1.0,
        pitch_semitones: 0.0,
        eq_enabled: false,
        stems_active: false,
        outro_ms: 0,
    }
}

/// Plays `uri` for `seconds` and collects what would be sent.
fn play(uri: &str, seconds: u64) -> Vec<ServerPlay> {
    let mut watch = ServerPlayWatch::new();
    (0..=seconds)
        .filter_map(|s| watch.on_sample(&sample(s, "item-1"), Some(uri)))
        .collect()
}

#[test]
fn a_server_track_is_reported_once_when_it_counts_as_a_play() {
    let uri = "auralune-provider://navidrome/track/s-1";

    assert!(play(uri, 10).is_empty(), "too short to count");
    assert_eq!(
        play(uri, 60),
        [ServerPlay {
            provider_id: "navidrome".to_string(),
            track_id: "s-1".to_string(),
            // The first tick only anchors the event; time counts from the second.
            started_at: 1_001,
        }]
    );
}

#[test]
fn local_files_and_streams_are_not_reported() {
    assert!(play("file:///music/song.flac", 60).is_empty());
    assert!(play("https://radio.example/stream", 60).is_empty());
}
