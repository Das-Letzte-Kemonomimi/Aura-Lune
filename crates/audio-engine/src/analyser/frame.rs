//! One visualizer frame: the levels and spectrum of the audio around a position.

use super::history::{Located, SampleHistory};
use crate::fft::{Transform, forward_f32};
use crate::spectrum::{DISPLAY_BANDS, band_edges, band_levels, fft_size};
use rustfft::num_complex::Complex;
use std::f32::consts::TAU;

/// Largest amplitude a level can carry: 6 dB above full scale.
const LEVEL_FULL_RANGE: f32 = 2.0;
/// RMS is measured over this part of a second (50 ms).
const RMS_WINDOWS_PER_SEC: u64 = 20;
/// Longest stretch searched for the peak since the previous frame (100 ms), and the usual one.
const MAX_PEAK_WINDOWS_PER_SEC: u64 = 10;
const PEAK_WINDOWS_PER_SEC: u64 = 60;

/// What the visualizers and meters show at one moment. Pairs are left and right.
#[derive(Debug, Clone, PartialEq)]
pub struct VisualFrame {
    /// Highest sample since the previous frame (1 = 0 dBFS).
    pub peak: [f32; 2],
    /// RMS amplitude (a full-scale sine reads 0.707).
    pub rms: [f32; 2],
    /// Band levels, `0..=255` for `SPECTRUM_FLOOR_DB..=0` dBFS.
    pub bands: [[u8; DISPLAY_BANDS]; 2],
}

impl VisualFrame {
    pub const SILENT: Self = Self {
        peak: [0.0; 2],
        rms: [0.0; 2],
        bands: [[0; DISPLAY_BANDS]; 2],
    };

    /// Wire format read by `src/state/visualizerFeed.ts`: peak L/R and RMS L/R as little-endian
    /// `u16` (65535 = [`LEVEL_FULL_RANGE`]), then the bands of the left and the right channel.
    pub fn to_bytes(&self) -> Vec<u8> {
        let level = |amplitude: f32| {
            let share = (amplitude / LEVEL_FULL_RANGE).clamp(0.0, 1.0);
            ((share * f32::from(u16::MAX)).round() as u16).to_le_bytes()
        };
        self.peak
            .into_iter()
            .chain(self.rms)
            .flat_map(level)
            .chain(self.bands.into_iter().flatten())
            .collect()
    }
}

/// The FFT and its tables for one sample rate.
struct Plan {
    sample_rate: u32,
    window: Vec<f32>,
    fft: Transform<f32>,
    edges: [f32; DISPLAY_BANDS + 1],
}

impl Plan {
    fn new(sample_rate: u32) -> Self {
        let size = fft_size(sample_rate);
        // Scaled so that the centre bin of a full-scale sine comes out as 1.
        let gain = 4.0 / size as f32;
        Self {
            sample_rate,
            window: (0..size)
                .map(|i| gain * (0.5 - 0.5 * (TAU * i as f32 / size as f32).cos()))
                .collect(),
            fft: forward_f32(size),
            edges: band_edges(sample_rate),
        }
    }

    /// Both channels share one transform: left is the real part, right the imaginary part.
    fn bands(&mut self, frames: impl Iterator<Item = [f32; 2]>) -> [[u8; DISPLAY_BANDS]; 2] {
        for ((slot, frame), &w) in self.fft.buffer.iter_mut().zip(frames).zip(&self.window) {
            *slot = Complex::new(frame[0] * w, frame[1] * w);
        }
        self.fft.run();
        let spectrum = &self.fft.buffer;
        let size = spectrum.len();
        let quantize = |level: f32| (level * 255.0).round() as u8;
        let left = |bin: usize| (spectrum[bin] + spectrum[size - bin].conj()).norm_sqr() / 4.0;
        let right = |bin: usize| (spectrum[bin] - spectrum[size - bin].conj()).norm_sqr() / 4.0;
        [
            band_levels(&self.edges, size / 2 + 1, left).map(quantize),
            band_levels(&self.edges, size / 2 + 1, right).map(quantize),
        ]
    }
}

/// Builds [`VisualFrame`]s from a [`SampleHistory`].
#[derive(Default)]
pub struct FrameAnalyser {
    plan: Option<Plan>,
    /// Frame heard at the previous call.
    last_frame: u64,
}

impl FrameAnalyser {
    /// The frame for stream time `time` (s). `None` while the history does not have that audio.
    pub fn analyse(&mut self, history: &SampleHistory, time: f64) -> Option<VisualFrame> {
        let Located { frame, run } = history.locate(time)?;
        let rate = history.sample_rate();
        let plan = match &mut self.plan {
            Some(plan) if plan.sample_rate == rate => plan,
            slot => slot.insert(Plan::new(rate)),
        };
        let size = plan.window.len() as u64;
        if run.end - run.start < size {
            return None;
        }
        // Centred on what is heard, moved inwards at the ends of the audio.
        let around = |length: u64| {
            let start = frame
                .saturating_sub(length / 2)
                .clamp(run.start, run.end - length);
            start..start + length
        };
        let bands = plan.bands(history.frames(around(size)));

        let rate = u64::from(rate);
        let since_last = frame.saturating_sub(self.last_frame);
        let peak_length = if (1..=rate / MAX_PEAK_WINDOWS_PER_SEC).contains(&since_last) {
            since_last
        } else {
            rate / PEAK_WINDOWS_PER_SEC
        };
        self.last_frame = frame;
        let peak_end = frame.clamp(run.start + 1, run.end);
        let peak_start = peak_end.saturating_sub(peak_length).max(run.start);
        let peak = history
            .frames(peak_start..peak_end)
            .fold([0.0f32; 2], |[l, r], [a, b]| {
                [l.max(a.abs()), r.max(b.abs())]
            });

        let rms_length = (rate / RMS_WINDOWS_PER_SEC).min(size);
        let energy = history
            .frames(around(rms_length))
            .fold([0.0f32; 2], |[l, r], [a, b]| [l + a * a, r + b * b]);
        Some(VisualFrame {
            peak,
            rms: energy.map(|sum| (sum / rms_length as f32).sqrt()),
            bands,
        })
    }
}
