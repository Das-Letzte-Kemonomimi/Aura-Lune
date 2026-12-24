use dsp_api::{AudioFormat, DspEngine, DspParams, semitones_to_pitch_ratio};

#[test]
fn test_semitones_to_ratio() {
    let eps = 1e-6;
    assert!((semitones_to_pitch_ratio(0.0) - 1.0).abs() < eps);
    assert!((semitones_to_pitch_ratio(12.0) - 2.0).abs() < eps);
    assert!((semitones_to_pitch_ratio(-12.0) - 0.5).abs() < eps);
    assert!((semitones_to_pitch_ratio(24.0) - 4.0).abs() < eps);
}

#[test]
fn test_params_validation() {
    assert!(DspParams::new(DspEngine::SoundTouch, 0.0, 1.0, 1.0).is_ok());
    assert!(DspParams::new(DspEngine::SoundTouch, 12.0, 2.0, 1.0).is_ok());
    assert!(DspParams::new(DspEngine::SoundTouch, -12.0, 0.5, 1.0).is_ok());
    assert!(DspParams::new(DspEngine::SoundTouch, 13.0, 1.0, 1.0).is_err());
    assert!(DspParams::new(DspEngine::SoundTouch, 0.0, 0.4, 1.0).is_err());
    assert!(DspParams::new(DspEngine::SoundTouch, 0.0, 2.5, 1.0).is_err());
    assert!(DspParams::new(DspEngine::SoundTouch, 25.0, 1.0, 1.0).is_err());
    assert!(DspParams::new(DspEngine::SoundTouch, 0.0, 0.1, 1.0).is_err());
    assert!(DspParams::new(DspEngine::SoundTouch, 0.0, 1.0, 5.0).is_err());
    assert!(DspParams::new(DspEngine::RubberBand, -24.0, 0.15, 4.0).is_ok());
    assert!(DspParams::new(DspEngine::RubberBand, 24.0, 4.0, 0.15).is_ok());
}

#[test]
fn test_audio_format_validation() {
    assert!(AudioFormat::new(44100, 2).is_ok());
    assert!(AudioFormat::new(0, 2).is_err());
    assert!(AudioFormat::new(48000, 0).is_err());
    assert!(AudioFormat::new(48000, 17).is_err());
}

#[test]
fn test_dsp_engine_name_round_trip_and_fallback() {
    for e in [DspEngine::Bypass]
        .into_iter()
        .chain(DspEngine::TIME_STRETCHERS)
    {
        assert_eq!(DspEngine::from_name(e.as_str()), e);
        assert_eq!(e.to_string(), e.as_str());
    }
    assert_eq!(DspEngine::from_name("soundtouch"), DspEngine::SoundTouch);
    // The name that settings and presets saved before R3 could be chosen: it always meant R2.
    assert_eq!(DspEngine::from_name("RUBBERBAND"), DspEngine::RubberBand);
    assert_eq!(
        DspEngine::from_name("rubberbandr3"),
        DspEngine::RubberBandR3
    );
    assert_eq!(DspEngine::from_name(""), DspEngine::Bypass);
    assert_eq!(DspEngine::from_name("unknown"), DspEngine::Bypass);
}

#[test]
fn capabilities_and_validation_use_the_same_limits() {
    for engine in [DspEngine::Bypass]
        .into_iter()
        .chain(DspEngine::TIME_STRETCHERS)
    {
        let caps = engine.capabilities();
        for (pitch, tempo) in [
            (caps.min_pitch_semitones, caps.min_tempo_ratio),
            (caps.max_pitch_semitones, caps.max_tempo_ratio),
        ] {
            assert!(DspParams::new(engine, pitch, tempo, 1.0).is_ok());
            assert!(DspParams::new(engine, pitch * 1.01, tempo, 1.0).is_err());
        }
        assert!(DspParams::new(engine, 0.0, caps.min_tempo_ratio * 0.99, 1.0).is_err());
        assert!(DspParams::new(engine, 0.0, caps.max_tempo_ratio * 1.01, 1.0).is_err());
    }
}
