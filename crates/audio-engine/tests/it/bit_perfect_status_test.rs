use audio_engine::pipeline::AudioEngine;
use domain::bit_perfect::ProcessingStage;
use domain::dynamics::DynamicsState;
use dsp_api::DspEngine;

#[test]
fn the_status_snapshot_names_the_stages_that_change_samples() {
    let engine = AudioEngine::new().expect("engine");

    // Out of the box only the hearing-protection limiter touches the samples.
    assert_eq!(
        engine.status_snapshot().processing_stages,
        vec![ProcessingStage::Limiter]
    );

    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    assert_eq!(engine.status_snapshot().processing_stages, Vec::new());

    engine.set_volume(0.5).expect("volume");
    engine.set_equalizer_enabled(true);
    engine.set_user_preamp(-3.0);
    engine.set_bass_boost(4.0);
    assert_eq!(
        engine.status_snapshot().processing_stages,
        vec![
            ProcessingStage::GraphicEq,
            ProcessingStage::Preamp,
            ProcessingStage::BassBoost,
            ProcessingStage::Volume,
        ]
    );
}

#[test]
fn selecting_a_dsp_engine_is_reported() {
    let engine = AudioEngine::new().expect("engine");
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");

    engine
        .set_dsp_engine(DspEngine::SoundTouch)
        .expect("dsp engine");

    assert_eq!(
        engine.status_snapshot().processing_stages,
        vec![ProcessingStage::DspEngine]
    );
}
