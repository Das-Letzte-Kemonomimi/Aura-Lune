use audio_engine::{test_dsp_engine, test_processor};
use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams, ProcessStatus};

#[test]
fn both_bundled_engines_pass() {
    test_dsp_engine(DspEngine::RubberBand).unwrap();
    test_dsp_engine(DspEngine::SoundTouch).unwrap();
}

/// Writes `sample` for every input sample that tempo 1.25 leaves over.
struct Broken {
    sample: f32,
}

impl AudioProcessor for Broken {
    fn name(&self) -> &'static str {
        "broken"
    }
    fn prepare(&mut self, _: AudioFormat, _: usize) -> Result<(), DspError> {
        Ok(())
    }
    fn set_params(&mut self, _: DspParams) -> Result<(), DspError> {
        Ok(())
    }
    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        output.extend(std::iter::repeat_n(self.sample, input.len() * 4 / 5));
        Ok(ProcessStatus::Ok)
    }
    fn latency_frames(&self) -> usize {
        0
    }
    fn reset(&mut self) -> Result<(), DspError> {
        Ok(())
    }
    fn drain(&mut self, _: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        Ok(ProcessStatus::Eos)
    }
}

#[test]
fn an_engine_that_returns_silence_or_garbage_fails() {
    for sample in [0.0, f32::NAN] {
        assert!(test_processor(DspEngine::SoundTouch, &mut Broken { sample }).is_err());
    }
    test_processor(DspEngine::SoundTouch, &mut Broken { sample: 0.5 }).unwrap();
}
