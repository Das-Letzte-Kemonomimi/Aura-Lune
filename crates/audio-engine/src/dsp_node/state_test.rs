use super::*;

const FORMAT: AudioFormat = AudioFormat {
    sample_rate: 44_100,
    channels: 2,
};

struct Broken;

impl AudioProcessor for Broken {
    fn name(&self) -> &'static str {
        "Broken"
    }
    fn prepare(&mut self, _: AudioFormat, _: usize) -> Result<(), DspError> {
        Err(DspError::FormatError("no memory".into()))
    }
    fn set_params(&mut self, _: DspParams) -> Result<(), DspError> {
        Ok(())
    }
    fn process(&mut self, _: &[f32], _: &mut Vec<f32>) -> Result<(), DspError> {
        unreachable!("never prepared")
    }
    fn drain(&mut self, _: &mut Vec<f32>) -> Result<(), DspError> {
        Ok(())
    }
    fn reset(&mut self) -> Result<(), DspError> {
        Ok(())
    }
    fn latency_frames(&self) -> usize {
        0
    }
}

/// A state in the middle of a stream with `params` in use.
fn playing_state(params: DspParams) -> DspNodeState {
    let mut state = DspNodeState::new(Arc::new(AtomicU64::new(LATENCY_UNKNOWN)));
    state.format = Some(FORMAT);
    switch_to(&mut state, params);
    state
}

fn switch_to(state: &mut DspNodeState, params: DspParams) {
    state.set_params(params);
    if let Some((format, block_size)) = state.missing_preparation(params.engine) {
        let prepared = PreparedEngine::prepare(params, format, block_size).unwrap();
        state.install_prepared(prepared);
    }
}

/// How many times longer the selected engine makes one second of a tone.
fn stretch(state: &mut DspNodeState) -> f64 {
    let input: Vec<f32> = (0..FORMAT.sample_rate)
        .flat_map(|i| [(i as f32 * 0.06).sin(); 2])
        .collect();
    let mut output = Vec::new();
    let processor = processor_of(&mut state.prepared, state.params.engine).unwrap();
    processor.process(&input, &mut output).unwrap();
    processor.drain(&mut output).unwrap();
    output.len() as f64 / input.len() as f64
}

#[test]
fn an_engine_that_failed_to_prepare_is_not_used() {
    let params = DspParams::default();
    assert!(PreparedEngine::with_processor(Box::new(Broken), params, FORMAT, 2048).is_none());
}

#[test]
fn switching_the_engine_applies_the_current_parameters() {
    let half_tempo = DspParams::new(DspEngine::RubberBand, 0.0, 0.5, 1.0).unwrap();
    let mut state = playing_state(half_tempo);

    switch_to(&mut state, half_tempo.for_engine(DspEngine::SoundTouch));

    let stretch = stretch(&mut state);
    assert!((stretch - 2.0).abs() < 0.3, "stretched {stretch} times");
}

/// The streaming thread prepares for a new format while the user picks another engine.
#[test]
fn an_engine_prepared_too_late_does_not_replace_the_selected_one() {
    let soundtouch = DspParams::default().for_engine(DspEngine::SoundTouch);
    let mut state = playing_state(soundtouch);
    let late = soundtouch.for_engine(DspEngine::RubberBand);

    let rejected = state.install_prepared(PreparedEngine::prepare(late, FORMAT, 2048).unwrap());

    assert!(rejected.is_some());
    assert_eq!(state.prepared_engine(), Some(DspEngine::SoundTouch));
}

#[test]
fn the_output_segment_stays_open_in_bypass_too() {
    gst::init().unwrap();
    let mut state = playing_state(DspParams::default());
    let mut segment = gst::FormattedSegment::<gst::ClockTime>::new();
    segment.set_start(gst::ClockTime::from_mseconds(20));
    segment.set_stop(gst::ClockTime::from_mseconds(320));

    let open = state.begin_segment(&segment).expect("a replacement");

    assert_eq!(open.start(), Some(gst::ClockTime::from_mseconds(20)));
    assert_eq!(open.stop(), None);
}
