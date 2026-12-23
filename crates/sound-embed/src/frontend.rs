//! The audio front-end CLAP was trained with: a 10 second, 48 kHz mono clip as a log-mel
//! spectrogram. It follows `ClapFeatureExtractor` of Hugging Face Transformers (`rand_trunc` /
//! `repeatpad`): periodic Hann window of 1024, hop 480, reflect padding, 64 Slaney mel bands from
//! 50 Hz to 14 kHz, in decibels.

use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};
use std::borrow::Cow;
use std::sync::Arc;

pub const SAMPLE_RATE: u32 = 48_000;
/// Samples in one clip (10 s).
pub const WINDOW_SAMPLES: usize = 480_000;
const FFT_SIZE: usize = 1024;
const HOP: usize = 480;
const BINS: usize = FFT_SIZE / 2 + 1;
pub const MEL_BANDS: usize = 64;
/// Spectrogram frames of one clip.
pub const FRAMES: usize = WINDOW_SAMPLES / HOP + 1;
const MIN_HZ: f64 = 50.0;
const MAX_HZ: f64 = 14_000.0;
/// Quietest band energy, so silence does not become minus infinity.
const MEL_FLOOR: f64 = 1e-10;

/// Slaney's mel scale: linear below 1 kHz, logarithmic above.
fn hz_to_mel(hz: f64) -> f64 {
    if hz >= 1000.0 {
        15.0 + (hz / 1000.0).ln() * (27.0 / 6.4_f64.ln())
    } else {
        3.0 * hz / 200.0
    }
}

fn mel_to_hz(mel: f64) -> f64 {
    if mel >= 15.0 {
        1000.0 * ((mel - 15.0) * (6.4_f64.ln() / 27.0)).exp()
    } else {
        200.0 * mel / 3.0
    }
}

/// One mel filter: the first FFT bin it covers and its weights.
struct Filter {
    first_bin: usize,
    weights: Vec<f64>,
}

fn filter_bank() -> Vec<Filter> {
    let (low, high) = (hz_to_mel(MIN_HZ), hz_to_mel(MAX_HZ));
    let edges: Vec<f64> = (0..MEL_BANDS + 2)
        .map(|i| mel_to_hz(low + (high - low) * i as f64 / (MEL_BANDS + 1) as f64))
        .collect();
    let bin_hz = f64::from(SAMPLE_RATE / 2) / (BINS - 1) as f64;
    edges
        .windows(3)
        .map(|edge| {
            let (left, centre, right) = (edge[0], edge[1], edge[2]);
            // Slaney normalisation: every filter has about the same energy.
            let scale = 2.0 / (right - left);
            let mut first_bin = BINS;
            let mut weights = Vec::new();
            for bin in 0..BINS {
                let hz = bin as f64 * bin_hz;
                let weight = ((hz - left) / (centre - left)).min((right - hz) / (right - centre));
                if weight > 0.0 {
                    first_bin = first_bin.min(bin);
                    weights.push(weight * scale);
                }
            }
            Filter { first_bin, weights }
        })
        .collect()
}

/// Cuts or fills a clip to exactly [`WINDOW_SAMPLES`]: a short clip is repeated as often as it
/// fits whole, and the rest is silence.
fn fit_window(samples: &[f32]) -> Cow<'_, [f32]> {
    if let Some(clip) = samples.get(..WINDOW_SAMPLES) {
        return Cow::Borrowed(clip);
    }
    let mut clip = Vec::with_capacity(WINDOW_SAMPLES);
    if !samples.is_empty() {
        for _ in 0..WINDOW_SAMPLES / samples.len() {
            clip.extend_from_slice(samples);
        }
    }
    clip.resize(WINDOW_SAMPLES, 0.0);
    Cow::Owned(clip)
}

/// Reusable spectrogram computation.
pub struct MelFrontend {
    window: Vec<f32>,
    filters: Vec<Filter>,
    fft: Arc<dyn Fft<f32>>,
}

impl Default for MelFrontend {
    fn default() -> Self {
        Self::new()
    }
}

impl MelFrontend {
    pub fn new() -> Self {
        let window = (0..FFT_SIZE)
            .map(|i| {
                let phase = 2.0 * std::f64::consts::PI * i as f64 / FFT_SIZE as f64;
                (0.5 - 0.5 * phase.cos()) as f32
            })
            .collect();
        Self {
            window,
            filters: filter_bank(),
            fft: FftPlanner::new().plan_fft_forward(FFT_SIZE),
        }
    }

    /// The log-mel spectrogram of a 48 kHz mono clip, `FRAMES × MEL_BANDS`, row per frame.
    pub fn log_mel(&self, samples: &[f32]) -> Vec<f32> {
        let clip = fit_window(samples);
        let half = FFT_SIZE / 2;
        let mut padded = Vec::with_capacity(WINDOW_SAMPLES + FFT_SIZE);
        padded.extend(clip[1..=half].iter().rev());
        padded.extend_from_slice(&clip);
        padded.extend(
            clip[WINDOW_SAMPLES - half - 1..WINDOW_SAMPLES - 1]
                .iter()
                .rev(),
        );

        let mut out = Vec::with_capacity(FRAMES * MEL_BANDS);
        let mut buffer = vec![Complex::new(0.0f32, 0.0); FFT_SIZE];
        let mut scratch = vec![Complex::new(0.0f32, 0.0); self.fft.get_inplace_scratch_len()];
        let mut power = [0.0f64; BINS];
        for frame in 0..FRAMES {
            let start = frame * HOP;
            for ((slot, sample), weight) in buffer
                .iter_mut()
                .zip(&padded[start..start + FFT_SIZE])
                .zip(&self.window)
            {
                *slot = Complex::new(sample * weight, 0.0);
            }
            self.fft.process_with_scratch(&mut buffer, &mut scratch);
            for (energy, value) in power.iter_mut().zip(&buffer) {
                *energy = f64::from(value.re).powi(2) + f64::from(value.im).powi(2);
            }
            for filter in &self.filters {
                let energy: f64 = filter
                    .weights
                    .iter()
                    .zip(power.iter().skip(filter.first_bin))
                    .map(|(w, p)| w * p)
                    .sum();
                out.push((10.0 * energy.max(MEL_FLOOR).log10()) as f32);
            }
        }
        out
    }
}
