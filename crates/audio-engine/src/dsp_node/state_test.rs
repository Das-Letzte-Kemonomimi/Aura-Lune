use super::*;
use dsp_api::ProcessStatus;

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
    fn process(&mut self, _: &[f32], _: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        unreachable!("never prepared")
    }
    fn drain(&mut self, _: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        Ok(ProcessStatus::Buffering)
    }
    fn reset(&mut self) -> Result<(), DspError> {
        Ok(())
    }
    fn latency_frames(&self) -> usize {
        0
    }
}

/// A state with every engine ready, as after switching between them.
fn all_prepared(params: DspParams) -> DspNodeState {
    let mut state = DspNodeState::new(Arc::new(AtomicU64::new(LATENCY_UNKNOWN)));
    state.format = Some(FORMAT);
    state.params = params;
    for engine in DspEngine::TIME_STRETCHERS {
        let prepared = PreparedEngine::prepare(engine, FORMAT, state.block_size, params).unwrap();
        state.install_prepared(FORMAT, state.block_size, prepared);
    }
    state
}

/// How many times longer SoundTouch makes one second of a tone.
fn soundtouch_stretch(state: &mut DspNodeState) -> f64 {
    let input: Vec<f32> = (0..FORMAT.sample_rate)
        .flat_map(|i| [(i as f32 * 0.06).sin(); 2])
        .collect();
    let mut output = Vec::new();
    let soundtouch = state.processors.get_mut(DspEngine::SoundTouch).unwrap();
    soundtouch.process(&input, &mut output).unwrap();
    soundtouch.drain(&mut output).unwrap();
    output.len() as f64 / input.len() as f64
}

#[test]
fn an_engine_that_failed_to_prepare_is_not_used() {
    assert!(prepared(Box::new(Broken), FORMAT, 2048, DspParams::default()).is_none());
}

#[test]
fn parameters_reach_only_the_selected_engine() {
    let mut state = all_prepared(DspParams::default());

    state
        .set_params(DspParams::new(DspEngine::RubberBand, 0.0, 0.5, 1.0).unwrap())
        .unwrap();

    let stretch = soundtouch_stretch(&mut state);
    assert!((stretch - 1.0).abs() < 0.2, "stretched {stretch} times");
}

#[test]
fn switching_the_engine_applies_the_current_parameters() {
    let mut state = all_prepared(DspParams::default());
    state
        .set_params(DspParams::new(DspEngine::RubberBand, 0.0, 0.5, 1.0).unwrap())
        .unwrap();

    state.set_engine(DspEngine::SoundTouch);

    let stretch = soundtouch_stretch(&mut state);
    assert!((stretch - 2.0).abs() < 0.3, "stretched {stretch} times");
}

#[test]
fn the_output_segment_stays_open_in_bypass_too() {
    gst::init().unwrap();
    let mut state = all_prepared(DspParams::default());
    let mut segment = gst::FormattedSegment::<gst::ClockTime>::new();
    segment.set_start(gst::ClockTime::from_mseconds(20));
    segment.set_stop(gst::ClockTime::from_mseconds(320));

    let open = state.begin_segment(&segment).expect("a replacement");

    assert_eq!(open.start(), Some(gst::ClockTime::from_mseconds(20)));
    assert_eq!(open.stop(), None);
}
