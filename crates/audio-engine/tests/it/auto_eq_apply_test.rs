//! Applying an AutoEQ profile changes bands, preamp and enable together, so the output never has
//! the new bands with the old preamp.

use audio_engine::AudioEngine;

#[test]
fn an_autoeq_profile_sets_bands_preamp_and_enable_in_one_step() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_equalizer_preamp(0.0);
    assert!(!engine.sound_profile().equalizer_enabled);

    let bands = [6.0, 5.0, 4.0, 2.0, 0.0, 0.0, -1.0, -2.0, -3.0, -4.0];
    engine
        .apply_auto_eq_profile(&bands, -6.5)
        .expect("profile applies");

    assert_eq!(engine.sound_profile().equalizer_bands, bands);
    assert_eq!(engine.sound_profile().equalizer_preamp_db, -6.5);
    assert!(engine.sound_profile().equalizer_enabled);
}

#[test]
fn an_autoeq_profile_is_clamped_to_the_engine_ranges() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let bands = [20.0, -40.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];

    engine
        .apply_auto_eq_profile(&bands, -40.0)
        .expect("profile applies");

    assert_eq!(engine.sound_profile().equalizer_bands[0], 12.0);
    assert_eq!(engine.sound_profile().equalizer_bands[1], -24.0);
    assert_eq!(engine.sound_profile().equalizer_preamp_db, -24.0);
}

#[test]
fn a_non_finite_preamp_falls_back_to_zero() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine
        .apply_auto_eq_profile(&[0.0; 10], f64::NAN)
        .expect("profile applies");
    assert_eq!(engine.sound_profile().equalizer_preamp_db, 0.0);
}
