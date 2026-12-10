use domain::bit_perfect::{active_stages, ProcessingStage, SignalPath};
use domain::dynamics::{SaturatorConfig, SaturatorMode, StereoWidenerConfig};
use domain::replaygain::ReplayGainMode;

/// Asserts that changing one thing on a clean path reports exactly that stage.
fn assert_only(stage: ProcessingStage, change: impl FnOnce(&mut SignalPath)) {
    let mut path = SignalPath::default();
    change(&mut path);
    assert_eq!(active_stages(&path), vec![stage]);
}

fn assert_clean(change: impl FnOnce(&mut SignalPath)) {
    let mut path = SignalPath::default();
    change(&mut path);
    assert_eq!(active_stages(&path), Vec::new());
}

#[test]
fn an_untouched_path_is_bit_perfect() {
    assert_clean(|_| {});
}

#[test]
fn mixing_stems_breaks_bit_perfect() {
    assert_only(ProcessingStage::StemMixer, |p| p.stems_active = true);
}

#[test]
fn crossfading_two_tracks_breaks_bit_perfect() {
    assert_only(ProcessingStage::Crossfade, |p| p.crossfade_active = true);
}

#[test]
fn a_dsp_engine_breaks_bit_perfect_even_at_neutral_settings() {
    assert_only(ProcessingStage::DspEngine, |p| p.dsp_engine_active = true);
}

#[test]
fn tempo_pitch_and_rate_break_bit_perfect_when_an_engine_applies_them() {
    let expected = vec![ProcessingStage::DspEngine, ProcessingStage::PitchTempo];
    for change in [
        |p: &mut SignalPath| p.tempo_ratio = 1.1,
        |p: &mut SignalPath| p.pitch_semitones = -2.0,
        |p: &mut SignalPath| p.rate_ratio = 0.9,
    ] {
        let mut path = SignalPath {
            dsp_engine_active: true,
            ..SignalPath::default()
        };
        change(&mut path);
        assert_eq!(active_stages(&path), expected);
    }
}

#[test]
fn tempo_and_pitch_are_ignored_while_the_engine_is_bypassed() {
    assert_clean(|p| {
        p.tempo_ratio = 1.25;
        p.pitch_semitones = 3.0;
        p.rate_ratio = 0.8;
    });
}

#[test]
fn reverb_breaks_bit_perfect() {
    assert_only(ProcessingStage::Reverb, |p| p.reverb_active = true);
}

#[test]
fn graphic_eq_breaks_bit_perfect() {
    assert_only(ProcessingStage::GraphicEq, |p| p.graphic_eq_enabled = true);
}

#[test]
fn preamp_gain_or_cut_breaks_bit_perfect() {
    assert_only(ProcessingStage::Preamp, |p| p.preamp_db = -3.0);
    assert_only(ProcessingStage::Preamp, |p| p.preamp_db = 2.0);
}

#[test]
fn parametric_eq_breaks_bit_perfect_only_with_bands() {
    assert_only(ProcessingStage::ParametricEq, |p| {
        p.parametric_eq_enabled = true;
        p.parametric_eq_bands = 1;
    });
    assert_clean(|p| p.parametric_eq_enabled = true);
    assert_clean(|p| p.parametric_eq_bands = 5);
}

#[test]
fn bass_boost_breaks_bit_perfect() {
    assert_only(ProcessingStage::BassBoost, |p| p.bass_boost_db = 4.0);
}

#[test]
fn compressor_breaks_bit_perfect() {
    assert_only(ProcessingStage::Compressor, |p| p.compressor_enabled = true);
}

#[test]
fn saturator_breaks_bit_perfect_unless_its_mode_is_off() {
    let on = SaturatorConfig {
        enabled: true,
        ..SaturatorConfig::default()
    };
    assert_only(ProcessingStage::Saturator, |p| p.saturator = on);
    assert_clean(|p| {
        p.saturator = SaturatorConfig {
            mode: SaturatorMode::Off,
            ..on
        }
    });
}

#[test]
fn stereo_widener_breaks_bit_perfect_only_with_some_width() {
    assert_only(ProcessingStage::StereoWidener, |p| {
        p.stereo_widener = StereoWidenerConfig {
            enabled: true,
            width: 0.15,
        }
    });
    assert_clean(|p| {
        p.stereo_widener = StereoWidenerConfig {
            enabled: true,
            width: 0.0,
        }
    });
}

#[test]
fn crossfeed_breaks_bit_perfect() {
    assert_only(ProcessingStage::Crossfeed, |p| p.crossfeed_active = true);
}

#[test]
fn every_replaygain_mode_breaks_bit_perfect() {
    for mode in [
        ReplayGainMode::Track,
        ReplayGainMode::Album,
        ReplayGainMode::Auto,
    ] {
        assert_only(ProcessingStage::ReplayGain, |p| p.replaygain_mode = mode);
    }
}

#[test]
fn limiter_breaks_bit_perfect() {
    assert_only(ProcessingStage::Limiter, |p| p.limiter_active = true);
}

#[test]
fn volume_below_unity_breaks_bit_perfect() {
    assert_only(ProcessingStage::Volume, |p| p.volume = 0.8);
    assert_only(ProcessingStage::Volume, |p| p.volume = 0.0);
    assert_clean(|p| p.volume = 0.999_999_9);
}

#[test]
fn stages_are_listed_in_signal_chain_order() {
    let path = SignalPath {
        volume: 0.5,
        graphic_eq_enabled: true,
        dsp_engine_active: true,
        limiter_active: true,
        ..SignalPath::default()
    };
    assert_eq!(
        active_stages(&path),
        vec![
            ProcessingStage::DspEngine,
            ProcessingStage::GraphicEq,
            ProcessingStage::Limiter,
            ProcessingStage::Volume,
        ]
    );
}

#[test]
fn stage_names_serialise_in_snake_case_for_the_ui() {
    let json = serde_json::to_string(&[ProcessingStage::ReplayGain, ProcessingStage::GraphicEq])
        .expect("serialise stages");
    assert_eq!(json, r#"["replay_gain","graphic_eq"]"#);
}
