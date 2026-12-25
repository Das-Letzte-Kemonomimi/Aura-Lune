//! Repeat while the stem mixer is playing: the mix has no file to load again, it starts over.

use crate::common::*;
use audio_engine::PlayerEvent;
use domain::queue::LoopMode;
use domain::stem_project::{StemChannel, StemQualityTier};
use std::time::Duration;

fn channel(id: &str, file_path: String) -> StemChannel {
    StemChannel {
        id: id.to_string(),
        name: id.to_string(),
        parent_stem: None,
        file_path,
        color_hex: "#ffffff".to_string(),
        quality_tier: StemQualityTier::default(),
        volume: 0.75,
        pan: 0.0,
        mute: false,
        solo: false,
    }
}

#[test]
fn repeating_one_track_starts_the_stem_mix_over() {
    let tones = Tones::new("stem-repeat");
    let (engine, _capture) = capturing_engine(0);
    engine.set_loop_mode(LoopMode::Track);
    let vocals = channel("vocals", tones.item_lasting("vocals", 440.0, 0.3, 2).uri);
    engine
        .load_stem_project_channels(7, &[vocals], 1.0, None, None, true)
        .expect("stems");

    let mut events = run_until(&engine, reached(1200));
    events.extend(run_until(&engine, |e| {
        stopped(e)
            || e.position()
                .is_some_and(|p| p < Duration::from_millis(1000))
    }));
    assert!(!stopped(&engine), "playback stopped instead of repeating");
    events.extend(run_until(&engine, reached(1100)));

    assert!(looped(&events));
    assert!(!events.iter().any(|e| matches!(e, PlayerEvent::Error(_))));
    assert!(engine.is_stems_active());
    engine.stop().expect("stop");
}
