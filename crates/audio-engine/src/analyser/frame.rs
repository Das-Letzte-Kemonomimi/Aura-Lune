//! One visualizer frame: the levels and spectrum of the audio around a position.

use super::history::{Located, SampleHistory};
use super::loudness::{Loudness, LoudnessMeter};
use super::scope::{ScopeTrace, trace};
use crate::fft::{Transform, forward_f32};
use crate::spectrum::{DISPLAY_BANDS, Resolution, band_edges, band_level, resolution_at};
use rustfft::num_complex::Complex;
use std::f32::consts::PI;

/// Largest amplitude a level can carry: 6 dB above full scale.
pub(super) const LEVEL_FULL_RANGE: f32 = 2.0;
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
    pub loudness: Loudness,
    /// Band levels, `0..=255` for `SPECTRUM_FLOOR_DB..=0` dBFS.
    pub bands: [[u8; DISPLAY_BANDS]; 2],
    pub scope: ScopeTrace,
}

impl VisualFrame {
    pub const SILENT: Self = Self {
        peak: [0.0; 2],
        rms: [0.0; 2],
        loudness: Loudness::SILENT,
        bands: [[0; DISPLAY_BANDS]; 2],
        scope: ScopeTrace::FLAT,
    };

    /// Wire format read by `src/state/visualizerFeed.ts`, all little-endian: peak L/R, RMS L/R and
    /// the scope range as `u16` (65535 = [`LEVEL_FULL_RANGE`]), momentary and short-term loudness as
    /// `f32`, the bands as `u8` and the scope points as `i8`, each left then right.
    ///
    /// Keep it below 1024 bytes: Tauri delivers larger messages through a separate request.
    pub fn to_bytes(&self) -> Vec<u8> {
        let level = |amplitude: f32| {
            let share = (amplitude / LEVEL_FULL_RANGE).clamp(0.0, 1.0);
            ((share * f32::from(u16::MAX)).round() as u16).to_le_bytes()
        };
        self.peak
            .into_iter()
            .chain(self.rms)
            .chain([self.scope.range])
            .flat_map(level)
            .chain(self.loudness.momentary.to_le_bytes())
            .chain(self.loudness.short_term.to_le_bytes())
            .chain(self.bands.into_iter().flatten())
            .chain(self.scope.points.into_iter().flatten().map(|v| v as u8))
            .collect()
    }
}

/// One FFT of the audio around the heard position.
struct BandFft {
    window: Vec<f32>,
    /// Frames of the window before the heard position, where it is highest.
    past: usize,
    fft: Transform<f32>,
}

impl BandFft {
    fn new(resolution: Resolution, sample_rate: u32) -> Self {
        let size = resolution.fft_size(sample_rate);
        // The long window reaches back, not ahead: centred, it would show a kick drum long before
        // it is heard. Two Hann halves of any length keep the gain and the noise bandwidth.
        let future = match resolution {
            Resolution::Long => size / 4,
            Resolution::Short => size / 2,
        };
        let past = size - future;
        // Scaled so that the centre bin of a full-scale sine comes out as 1.
        let gain = 4.0 / size as f32;
        let hann = |share: f32| gain * (0.5 + 0.5 * (PI * share).cos());
        Self {
            window: (0..size)
                .map(|i| match i.checked_sub(past) {
                    Some(after) => hann(after as f32 / future as f32),
                    None => hann(1.0 - i as f32 / past as f32),
                })
                .collect(),
            past,
            fft: forward_f32(size),
        }
    }

    /// Both channels share one transform: left is the real part, right the imaginary part.
    fn run(&mut self, history: &SampleHistory, at: &Located) {
        let size = self.window.len();
        let frames = history.frames(at.window(self.past as u64, size as u64));
        for ((slot, frame), &w) in self.fft.buffer.iter_mut().zip(frames).zip(&self.window) {
            *slot = Complex::new(frame[0] * w, frame[1] * w);
        }
        self.fft.run();
    }

    /// Power of a bin in the left or right channel.
    fn power(&self, channel: usize, bin: usize) -> f32 {
        let spectrum = &self.fft.buffer;
        let mirrored = spectrum[(spectrum.len() - bin) % spectrum.len()].conj();
        let sum = if channel == 0 {
            spectrum[bin] + mirrored
        } else {
            spectrum[bin] - mirrored
        };
        sum.norm_sqr() / 4.0
    }
}

/// Everything prepared for one sample rate.
struct Plan {
    sample_rate: u32,
    long: BandFft,
    short: BandFft,
    edges: [f32; DISPLAY_BANDS + 1],
    loudness: LoudnessMeter,
}

impl Plan {
    fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate,
            long: BandFft::new(Resolution::Long, sample_rate),
            short: BandFft::new(Resolution::Short, sample_rate),
            edges: band_edges(sample_rate),
            loudness: LoudnessMeter::new(sample_rate),
        }
    }

    fn bands(&mut self, history: &SampleHistory, at: &Located) -> [[u8; DISPLAY_BANDS]; 2] {
        self.long.run(history, at);
        self.short.run(history, at);
        std::array::from_fn(|channel| {
            std::array::from_fn(|band| {
                let range = [self.edges[band], self.edges[band + 1]];
                let source = match resolution_at(range[0]) {
                    Resolution::Long => &self.long,
                    Resolution::Short => &self.short,
                };
                let level = band_level(range, self.sample_rate, source.window.len(), |bin| {
                    source.power(channel, bin)
                });
                (level * 255.0).round() as u8
            })
        })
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
        let at = history.locate(time)?;
        let Located { frame, run } = &at;
        let frame = *frame;
        let rate = history.sample_rate();
        let plan = match &mut self.plan {
            Some(plan) if plan.sample_rate == rate => plan,
            slot => slot.insert(Plan::new(rate)),
        };
        // The longest stretch any of the measurements below looks at.
        if run.end - run.start < plan.long.window.len() as u64 {
            return None;
        }
        let bands = plan.bands(history, &at);
        let loudness = plan.loudness.measure(history, &at);
        let scope = trace(history, &at);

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

        let rms_length = rate / RMS_WINDOWS_PER_SEC;
        let energy = history
            .frames(at.window(rms_length / 2, rms_length))
            .fold([0.0f32; 2], |[l, r], [a, b]| [l + a * a, r + b * b]);
        Some(VisualFrame {
            peak,
            rms: energy.map(|sum| (sum / rms_length as f32).sqrt()),
            loudness,
            bands,
            scope,
        })
    }
}
