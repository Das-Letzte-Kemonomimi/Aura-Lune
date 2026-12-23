//! Chromagram: windowed FFT, spectral peaks with parabolic interpolation, global tuning,
//! logarithmic compression and light overtone suppression.
//!
//! Input is mono samples; output is a 12-pitch-class vector per STFT frame. Frame vectors
//! are later aggregated by median within a beat (see [`StftChroma::beat_chroma`]).

use crate::fft::{forward_f32, Transform};
use std::f64::consts::PI;

/// STFT window size (≈186 ms at 22.05 kHz).
pub const CHROMA_FFT_SIZE: usize = 4096;
/// STFT hop (50% overlap).
pub const CHROMA_HOP: usize = 2048;
/// Lowest note considered (MIDI 38 = D2); below it the FFT resolution is too coarse.
const MIDI_LOW: f64 = 38.0;
/// Highest note considered (MIDI 96 = C7).
const MIDI_HIGH: f64 = 96.0;
/// A peak must reach at least this fraction of the frame's largest peak (≈ −30 dB).
const PEAK_REL_THRESHOLD: f32 = 0.03;
/// Strength of the logarithmic compression `ln(1 + γ·mag/max)`.
const LOG_COMPRESSION_GAMMA: f64 = 50.0;
/// Fraction of the fundamental's energy subtracted from the 3rd and 5th overtones.
const PARTIAL3_SUPPRESSION: f64 = 0.25;
const PARTIAL5_SUPPRESSION: f64 = 0.12;
/// Below this pitch (MIDI) the bass weight rises linearly from 0.15 to 1.
const BASS_FULL_WEIGHT_MIDI: f64 = 55.0;
/// Above this pitch (MIDI) the weight falls to 0.5 at `MIDI_HIGH`.
const TREBLE_ROLLOFF_MIDI: f64 = 84.0;
/// Minimum (summed) energy below which a chroma vector is treated as zero.
const MIN_CHROMA_NORM: f64 = 1e-5;

/// Spectral peak: pitch in (fractional) MIDI semitones and weight.
type Peak = (f64, f64);

/// Peaks of one frame together with its pre-window energy (RMS).
#[derive(Debug, Clone, Default)]
pub(super) struct FramePeaks {
    pub rms: f64,
    pub peaks: Vec<Peak>,
}

/// Single-frame analyser that reuses its FFT buffers.
pub(super) struct PeakAnalyzer {
    size: usize,
    window: Vec<f32>,
    fft: Transform<f32>,
    mags: Vec<f32>,
}

impl PeakAnalyzer {
    /// `size`: FFT size (power of two), `win_len`: Hann window length (≤ `size`).
    pub(super) fn new(size: usize, win_len: usize) -> Self {
        let win_len = win_len.clamp(2, size);
        let window = (0..win_len)
            .map(|i| (0.5 - 0.5 * (2.0 * PI * i as f64 / win_len as f64).cos()) as f32)
            .collect();
        Self {
            size,
            window,
            fft: forward_f32(size),
            mags: vec![0.0; size / 2],
        }
    }

    pub(super) fn analyze(&mut self, frame: &[f32], sample_rate: f64) -> FramePeaks {
        let n = frame.len().min(self.window.len());
        if n < 2 {
            return FramePeaks::default();
        }
        let rms = (frame[..n]
            .iter()
            .map(|&s| (s as f64) * (s as f64))
            .sum::<f64>()
            / n as f64)
            .sqrt();

        self.fft.load_windowed(&frame[..n], &self.window);
        self.fft.run();
        let half = self.size / 2;
        for (mag, bin) in self.mags.iter_mut().zip(&self.fft.buffer) {
            *mag = bin.norm_sqr().sqrt();
        }

        let bin_hz = sample_rate / self.size as f64;
        let k_min = ((midi_to_hz(MIDI_LOW) / bin_hz).floor() as usize).max(2);
        let k_max = ((midi_to_hz(MIDI_HIGH) / bin_hz).ceil() as usize).min(half.saturating_sub(2));
        if k_min >= k_max {
            return FramePeaks {
                rms,
                peaks: Vec::new(),
            };
        }
        let max_mag = self.mags[k_min..=k_max]
            .iter()
            .copied()
            .fold(0.0f32, f32::max);
        if max_mag < 1e-9 {
            return FramePeaks {
                rms,
                peaks: Vec::new(),
            };
        }

        let mut peaks: Vec<Peak> = Vec::new();
        for k in k_min..=k_max {
            let m = self.mags[k];
            let is_peak = m > self.mags[k - 1] && m >= self.mags[k + 1];
            if !is_peak || m < PEAK_REL_THRESHOLD * max_mag {
                continue;
            }
            let (a, b, c) = (
                (self.mags[k - 1] + 1e-12).ln() as f64,
                (m + 1e-12).ln() as f64,
                (self.mags[k + 1] + 1e-12).ln() as f64,
            );
            let denom = a - 2.0 * b + c;
            let delta = if denom.abs() > 1e-12 {
                (0.5 * (a - c) / denom).clamp(-0.5, 0.5)
            } else {
                0.0
            };
            let midi = hz_to_midi((k as f64 + delta) * bin_hz);
            if !(MIDI_LOW..=MIDI_HIGH).contains(&midi) {
                continue;
            }
            let weight =
                (1.0 + LOG_COMPRESSION_GAMMA * (m / max_mag) as f64).ln() * register_weight(midi);
            peaks.push((midi, weight));
        }
        suppress_harmonics(&mut peaks);
        FramePeaks { rms, peaks }
    }
}

fn midi_to_hz(midi: f64) -> f64 {
    440.0 * 2.0f64.powf((midi - 69.0) / 12.0)
}

fn hz_to_midi(hz: f64) -> f64 {
    69.0 + 12.0 * (hz / 440.0).log2()
}

/// Attenuates the bass (poorly resolved by the FFT and dominated by fundamentals) and the highs.
fn register_weight(midi: f64) -> f64 {
    if midi < BASS_FULL_WEIGHT_MIDI {
        let t = ((midi - MIDI_LOW) / (BASS_FULL_WEIGHT_MIDI - MIDI_LOW)).clamp(0.0, 1.0);
        return 0.15 + 0.85 * t;
    }
    if midi > TREBLE_ROLLOFF_MIDI {
        let t = ((midi - TREBLE_ROLLOFF_MIDI) / (MIDI_HIGH - TREBLE_ROLLOFF_MIDI)).clamp(0.0, 1.0);
        return 1.0 - 0.5 * t;
    }
    1.0
}

/// Subtracts part of a fundamental's energy from its 3rd and 5th overtones (peaks are sorted ascending).
fn suppress_harmonics(peaks: &mut [Peak]) {
    const TOLERANCE: f64 = 0.4;
    // 12·log2(3) and 12·log2(5) semitones above the fundamental.
    const PARTIALS: [(f64, f64); 2] = [
        (19.019_550_008_653_875, PARTIAL3_SUPPRESSION),
        (27.863_137_138_648_348, PARTIAL5_SUPPRESSION),
    ];
    for i in 0..peaks.len() {
        let (midi, weight) = peaks[i];
        if weight <= 0.0 {
            continue;
        }
        for (offset, beta) in PARTIALS {
            let target = midi + offset;
            for peak in peaks[i + 1..].iter_mut() {
                if peak.0 > target + TOLERANCE {
                    break;
                }
                if peak.0 >= target - TOLERANCE {
                    peak.1 = (peak.1 - beta * weight).max(0.0);
                }
            }
        }
    }
}

/// Global detuning (in semitones, `[-0.5, 0.5]`) as a weighted circular mean of the peaks'
/// deviations from the nearest semitone.
pub(super) fn estimate_tuning<'a>(frames: impl IntoIterator<Item = &'a FramePeaks>) -> f64 {
    let (mut sin_sum, mut cos_sum) = (0.0f64, 0.0f64);
    for frame in frames {
        for &(midi, weight) in &frame.peaks {
            if midi < 48.0 || weight <= 0.0 {
                continue;
            }
            let angle = 2.0 * PI * (midi - midi.round());
            sin_sum += weight * angle.sin();
            cos_sum += weight * angle.cos();
        }
    }
    if sin_sum.hypot(cos_sum) < 1e-9 {
        return 0.0;
    }
    sin_sum.atan2(cos_sum) / (2.0 * PI)
}

/// Builds an unnormalised chroma vector from the peaks after tuning correction.
pub(super) fn chroma_from_peaks(peaks: &[Peak], tuning: f64) -> [f64; 12] {
    let mut chroma = [0.0f64; 12];
    for &(midi, weight) in peaks {
        let pitch_class = ((midi - tuning).round() as i64).rem_euclid(12) as usize;
        chroma[pitch_class] += weight;
    }
    chroma
}

/// L2 normalisation; returns `false` (and zeroes the vector) when the energy is negligible.
pub(super) fn normalize_chroma(chroma: &mut [f64; 12]) -> bool {
    let norm = chroma.iter().map(|&v| v * v).sum::<f64>().sqrt();
    if norm <= MIN_CHROMA_NORM {
        *chroma = [0.0; 12];
        return false;
    }
    for v in chroma.iter_mut() {
        *v /= norm;
    }
    true
}

/// Extracts a chroma vector (12 pitch classes, L2 norm) for a single PCM frame:
/// Hann window, FFT, spectral peaks with logarithmic compression, overtone suppression and tuning
/// estimated from the frame itself.
pub fn extract_chroma_frame(frame: &[f32], sample_rate: f64) -> [f64; 12] {
    if frame.len() < 128 {
        return [0.0; 12];
    }
    let size = frame.len().next_power_of_two().clamp(256, 8192);
    let mut analyzer = PeakAnalyzer::new(size, frame.len().min(size));
    let analyzed = analyzer.analyze(frame, sample_rate);
    let tuning = estimate_tuning(std::iter::once(&analyzed));
    let mut chroma = chroma_from_peaks(&analyzed.peaks, tuning);
    normalize_chroma(&mut chroma);
    chroma
}

/// Chromagram of a whole track: STFT frames (L2-normalised) with centre time and RMS energy.
pub(super) struct StftChroma {
    /// Frame centre time in ms.
    pub times_ms: Vec<f64>,
    pub chroma: Vec<[f64; 12]>,
    pub rms: Vec<f64>,
    /// Global detuning used to build the chromagram (semitones).
    pub tuning: f64,
}

impl StftChroma {
    pub(super) fn compute(samples: &[f32], sample_rate: f64) -> Self {
        let mut out = Self {
            times_ms: Vec::new(),
            chroma: Vec::new(),
            rms: Vec::new(),
            tuning: 0.0,
        };
        if samples.len() < CHROMA_FFT_SIZE {
            return out;
        }
        let mut analyzer = PeakAnalyzer::new(CHROMA_FFT_SIZE, CHROMA_FFT_SIZE);
        let num_frames = (samples.len() - CHROMA_FFT_SIZE) / CHROMA_HOP + 1;
        let mut frames = Vec::with_capacity(num_frames);
        for f in 0..num_frames {
            let start = f * CHROMA_HOP;
            frames.push(analyzer.analyze(&samples[start..start + CHROMA_FFT_SIZE], sample_rate));
            out.times_ms
                .push((start + CHROMA_FFT_SIZE / 2) as f64 / sample_rate * 1000.0);
        }
        out.tuning = estimate_tuning(&frames);
        for frame in &frames {
            let mut chroma = chroma_from_peaks(&frame.peaks, out.tuning);
            normalize_chroma(&mut chroma);
            out.chroma.push(chroma);
            out.rms.push(frame.rms);
        }
        out
    }

    /// Median of the chroma vectors of frames whose centre lies in `[start_ms, end_ms)`
    /// (the nearest frame when there are none), L2-normalised, plus the median RMS.
    /// `column` is a work buffer.
    pub(super) fn beat_chroma(
        &self,
        start_ms: f64,
        end_ms: f64,
        column: &mut Vec<f64>,
    ) -> ([f64; 12], f64) {
        if self.times_ms.is_empty() {
            return ([0.0; 12], 0.0);
        }
        let lo = self.times_ms.partition_point(|&t| t < start_ms);
        let hi = self.times_ms.partition_point(|&t| t < end_ms);
        let (lo, hi) = if lo < hi {
            (lo, hi)
        } else {
            let nearest = lo.min(self.times_ms.len() - 1);
            (nearest, nearest + 1)
        };

        let mut chroma = [0.0f64; 12];
        for (pc, slot) in chroma.iter_mut().enumerate() {
            column.clear();
            column.extend(self.chroma[lo..hi].iter().map(|c| c[pc]));
            *slot = median(column);
        }
        column.clear();
        column.extend_from_slice(&self.rms[lo..hi]);
        let rms = median(column);
        normalize_chroma(&mut chroma);
        (chroma, rms)
    }
}

/// Median (reorders the elements); 0 for empty input.
pub(super) fn median(values: &mut [f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let odd = values.len() % 2 == 1;
    let mid = values.len() / 2;
    let (lower, &mut upper_middle, _) = values.select_nth_unstable_by(mid, f64::total_cmp);
    if odd {
        return upper_middle;
    }
    let lower_middle = lower.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    0.5 * (lower_middle + upper_middle)
}
