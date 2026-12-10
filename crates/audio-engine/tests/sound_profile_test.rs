//! A sound profile captured from one engine state and loaded back (nothing is played).

use audio_engine::AudioEngine;
use domain::bit_perfect::ProcessingStage;
use domain::dynamics::DynamicsState;
use domain::replaygain::ReplayGainMode;
use domain::{CrossfeedConfig, ParametricEqState, ReplayGainConfig};

/// An engine with the hearing-protection limiter off, so a flat profile is bit-perfect.
fn engine() -> AudioEngine {
    let engine = AudioEngine::new().expect("engine");
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    engine
}

#[test]
fn loading_a_profile_brings_back_every_remembered_setting() {
    let engine = engine();
    let flat = engine.sound_profile();

    engine
        .apply_auto_eq_profile(&[4.0, 3.0, 1.0, 0.0, 0.0, 0.0, 0.0, -1.0, -2.0, -3.0], -4.5)
        .expect("AutoEQ");
    engine
        .set_parametric_eq_state(&ParametricEqState {
            enabled: true,
            preamp_db: -2.0,
            ..ParametricEqState::default()
        })
        .expect("parametric EQ");
    engine
        .set_crossfeed(CrossfeedConfig {
            enabled: true,
            ..CrossfeedConfig::default()
        })
        .expect("crossfeed");
    engine
        .set_replaygain(ReplayGainConfig {
            mode: ReplayGainMode::Album,
            ..ReplayGainConfig::default()
        })
        .expect("ReplayGain");
    let headphones = engine.sound_profile();

    engine.apply_sound_profile(&flat).expect("flat");
    assert_eq!(engine.sound_profile(), flat);

    engine.apply_sound_profile(&headphones).expect("headphones");
    assert_eq!(engine.sound_profile(), headphones);
}

#[test]
fn the_bit_perfect_report_follows_the_loaded_profile() {
    let engine = engine();
    let flat = engine.sound_profile();
    assert_eq!(engine.status_snapshot().processing_stages, Vec::new());

    let mut equalized = flat.clone();
    equalized.equalizer_enabled = true;
    equalized.replaygain.mode = ReplayGainMode::Track;
    equalized.replaygain.prevent_clipping = false;
    engine.apply_sound_profile(&equalized).expect("equalized");
    let stages = engine.status_snapshot().processing_stages;
    assert!(stages.contains(&ProcessingStage::GraphicEq), "{stages:?}");
    assert!(stages.contains(&ProcessingStage::ReplayGain), "{stages:?}");

    engine.apply_sound_profile(&flat).expect("flat again");
    assert_eq!(engine.status_snapshot().processing_stages, Vec::new());
}
