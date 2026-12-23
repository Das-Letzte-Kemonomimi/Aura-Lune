mod common;

use common::tone;
use sound_embed::{FRAMES, MEL_BANDS, MelFrontend, SAMPLE_RATE, WINDOW_SAMPLES};

const SILENCE_DB: f32 = -100.0;

fn frame(spectrogram: &[f32], index: usize) -> &[f32] {
    &spectrogram[index * MEL_BANDS..(index + 1) * MEL_BANDS]
}

fn loudest_band(frame: &[f32]) -> usize {
    (0..frame.len())
        .max_by(|a, b| frame[*a].total_cmp(&frame[*b]))
        .unwrap_or(0)
}

#[test]
fn a_clip_becomes_one_row_of_mel_bands_per_frame() {
    let spectrogram = MelFrontend::new().log_mel(&tone(440.0, WINDOW_SAMPLES));
    assert_eq!(FRAMES, 1001);
    assert_eq!(spectrogram.len(), FRAMES * MEL_BANDS);
}

#[test]
fn silence_sits_at_the_floor() {
    let spectrogram = MelFrontend::new().log_mel(&vec![0.0; WINDOW_SAMPLES]);
    assert!(spectrogram.iter().all(|db| (db - SILENCE_DB).abs() < 1e-3));
}

#[test]
fn a_tone_lands_in_its_mel_band() {
    let frontend = MelFrontend::new();
    let low = frontend.log_mel(&tone(1_000.0, WINDOW_SAMPLES));
    let high = frontend.log_mel(&tone(8_000.0, WINDOW_SAMPLES));
    // 1 kHz is 15 mel, between the centres of bands 16 and 17 on a 50 Hz–14 kHz scale.
    assert!((16..=17).contains(&loudest_band(frame(&low, 500))));
    assert!(loudest_band(frame(&high, 500)) > 45);
}

#[test]
fn a_short_clip_is_repeated_when_it_fits_whole() {
    let spectrogram = MelFrontend::new().log_mel(&tone(1_000.0, WINDOW_SAMPLES / 2));
    assert!(frame(&spectrogram, 900).iter().any(|db| *db > 0.0));
}

#[test]
fn a_clip_that_does_not_fit_twice_is_followed_by_silence() {
    let six_seconds = SAMPLE_RATE as usize * 6;
    let spectrogram = MelFrontend::new().log_mel(&tone(1_000.0, six_seconds));
    assert!(frame(&spectrogram, 300).iter().any(|db| *db > 0.0));
    assert!(
        frame(&spectrogram, 900)
            .iter()
            .all(|db| (db - SILENCE_DB).abs() < 1e-3)
    );
}
