use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspParams};
use dsp_rubberband::RubberBandProcessor;

fn generate_sine_wave(
    sample_rate: u32,
    freq: f32,
    duration_secs: f32,
    channels: usize,
) -> Vec<f32> {
    let total_frames = (sample_rate as f32 * duration_secs) as usize;
    let mut buffer = Vec::with_capacity(total_frames * channels);
    let step = 2.0 * std::f32::consts::PI * freq / sample_rate as f32;

    for i in 0..total_frames {
        let val = (i as f32 * step).sin() * 0.5;
        for _ in 0..channels {
            buffer.push(val);
        }
    }
    buffer
}

/// Frequency of the middle of a stereo 48 kHz tone, from its rising zero crossings.
fn measured_frequency(stereo: &[f32]) -> f64 {
    let left: Vec<f32> = stereo.iter().step_by(2).copied().collect();
    let middle = &left[left.len() / 3..left.len() * 2 / 3];
    let crossings = middle
        .windows(2)
        .filter(|w| w[0] <= 0.0 && w[1] > 0.0)
        .count();
    crossings as f64 * 48_000.0 / middle.len() as f64
}

#[test]
fn faster_engine_shifts_pitch_and_tempo() {
    check_pitch_shift_and_tempo_stretch(DspEngine::RubberBand, RubberBandProcessor::new());
}

/// `prepare` fails unless the library really runs the engine that was asked for.
#[test]
fn finer_engine_shifts_pitch_and_tempo() {
    check_pitch_shift_and_tempo_stretch(DspEngine::RubberBandR3, RubberBandProcessor::finer());
}

fn check_pitch_shift_and_tempo_stretch(engine: DspEngine, mut processor: RubberBandProcessor) {
    let format = AudioFormat::new(48000, 2).unwrap();
    let block_size = 1024;
    processor
        .prepare(format, block_size)
        .expect("prepare failed");

    assert_eq!(processor.name(), engine.as_str());

    // 1. Check the latency
    assert!(processor.latency_frames() > 0);

    // 2. Pitch change test (+12 semitones, one octave up)
    let params = DspParams::new(engine, 12.0, 1.0, 1.0).unwrap();
    processor.set_params(params).unwrap();

    let input = generate_sine_wave(48000, 440.0, 0.5, 2);
    let mut output = Vec::new();

    for chunk in input.chunks(block_size * 2) {
        processor.process(chunk, &mut output).unwrap();
    }

    let before_drain = output.len();
    processor.drain(&mut output).unwrap();
    assert!(output.len() > before_drain, "the end of the sound is lost");

    assert!(!output.is_empty(), "{engine} must produce output samples");
    let pitch = measured_frequency(&output);
    assert!((pitch - 880.0).abs() < 20.0, "{engine} played {pitch} Hz");

    // 3. Check reset()
    processor.reset().expect("reset failed");

    // 4. Tempo change test (1.5x faster, tempo_ratio = 1.5)
    let params_tempo = DspParams::new(engine, 0.0, 1.5, 1.0).unwrap();
    processor.set_params(params_tempo).unwrap();

    let mut output_tempo = Vec::new();
    for chunk in input.chunks(block_size * 2) {
        processor.process(chunk, &mut output_tempo).unwrap();
    }
    processor.drain(&mut output_tempo).unwrap();

    let ratio = output_tempo.len() as f64 / input.len() as f64;
    assert!((0.55..0.85).contains(&ratio), "{engine} length {ratio}");
}
