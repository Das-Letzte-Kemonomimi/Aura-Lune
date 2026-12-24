//! Proves that a DSP engine works by running a short tone through it. Nothing is played.

use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams};
use dsp_rubberband::RubberBandProcessor;
use dsp_soundtouch::SoundTouchProcessor;

const SAMPLE_RATE: u32 = 48_000;
const CHANNELS: usize = 2;
const BLOCK_FRAMES: usize = 1024;
/// About half a second: longer than the latency of any engine.
const BLOCKS: usize = 24;
const TONE_HZ: f32 = 440.0;
const TONE_LEVEL: f32 = 0.5;
const TEMPO: f64 = 1.25;
/// The tone has an RMS of 0.35; an output far below that has lost the signal.
const MIN_RMS: f64 = 0.1;

/// Speeds a generated tone up with `engine` and checks the result. Bypass has nothing to test.
/// Takes a few milliseconds and touches no playback state.
pub fn test_dsp_engine(engine: DspEngine) -> Result<(), DspError> {
    match engine {
        DspEngine::Bypass => Ok(()),
        DspEngine::RubberBand => test_processor(engine, &mut RubberBandProcessor::new()),
        DspEngine::RubberBandR3 => test_processor(engine, &mut RubberBandProcessor::finer()),
        DspEngine::SoundTouch => test_processor(engine, &mut SoundTouchProcessor::new()),
    }
}

/// See [`test_dsp_engine`].
pub fn test_processor(
    engine: DspEngine,
    processor: &mut dyn AudioProcessor,
) -> Result<(), DspError> {
    processor.prepare(
        AudioFormat::new(SAMPLE_RATE, CHANNELS as u32)?,
        BLOCK_FRAMES,
    )?;
    processor.set_params(DspParams::new(engine, 0.0, TEMPO, 1.0)?)?;

    let input: Vec<f32> = (0..BLOCKS * BLOCK_FRAMES)
        .flat_map(|frame| {
            let phase = frame as f32 / SAMPLE_RATE as f32 * TONE_HZ * std::f32::consts::TAU;
            [phase.sin() * TONE_LEVEL; CHANNELS]
        })
        .collect();
    let mut output = Vec::new();
    for block in input.chunks(BLOCK_FRAMES * CHANNELS) {
        processor.process(block, &mut output)?;
    }
    processor.drain(&mut output)?;
    check_output(engine, input.len(), &output)
}

fn check_output(engine: DspEngine, input_len: usize, output: &[f32]) -> Result<(), DspError> {
    let failed = |message: &str| {
        Err(DspError::Internal {
            engine: engine.as_str(),
            message: message.to_string(),
        })
    };
    if output.iter().any(|sample| !sample.is_finite()) {
        return failed("The output contains invalid samples");
    }
    // Sped up, the tone has to get shorter, but not by much more than asked for.
    let ratio = output.len() as f64 / input_len as f64;
    if !(0.6..1.0).contains(&ratio) {
        return failed("The output has the wrong length");
    }
    let energy: f64 = output.iter().map(|&s| f64::from(s).powi(2)).sum();
    if (energy / output.len() as f64).sqrt() < MIN_RMS {
        return failed("The output is silent");
    }
    Ok(())
}
