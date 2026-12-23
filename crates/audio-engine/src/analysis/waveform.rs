//! Waveform peaks and FFT spectral profile for drawing the seekbar waveform.

use super::decode::{ANALYSIS_SAMPLE_RATE, DecodeEnd, DecodeSession};
use crate::AnalysisError;
use crate::fft::{Transform, forward_f32};
use domain::analysis::TrackWaveformData;
use rustfft::num_complex::Complex;
use std::f64::consts::PI;
use std::ops::Range;
use std::time::Duration;

/// Cache version for the FFT spectral waveform extractor.
/// Bump whenever FFT binning, compression, or normalisation changes.
pub const WAVEFORM_ANALYZER_VERSION: &str = "fft-v3";

/// Weight of the bucket's sample peak in the drawn amplitude. Kept small: on loud masters the
/// sample peak sits near full scale in almost every bucket and would flatten the wave into a block.
const PEAK_WEIGHT: f32 = 0.25;
/// Weight of the bucket's RMS (perceived loudness) in the drawn amplitude.
const RMS_WEIGHT: f32 = 0.75;
/// Amplitudes are scaled so this percentile of the buckets reaches 1.0; a few transients cannot
/// squash the rest of the track.
const NORMALISE_PERCENTILE: f32 = 0.98;
/// Contrast exponent (> 1) applied after normalising, so mid-level buckets stand clearly below loud ones.
const CONTRAST_EXPONENT: f32 = 1.5;
/// Smallest drawn amplitude, so silence still leaves a visible stub.
const MIN_AMPLITUDE: f32 = 0.05;

/// Turns raw per-bucket levels into drawable amplitudes in `MIN_AMPLITUDE..=1.0`, rounded to 3 decimals.
fn shape_levels(raw: &[f32]) -> Vec<f32> {
    if raw.is_empty() {
        return Vec::new();
    }
    let mut sorted: Vec<f32> = raw.to_vec();
    sorted.sort_by(f32::total_cmp);
    let idx = ((sorted.len() - 1) as f32 * NORMALISE_PERCENTILE).round() as usize;
    let reference = sorted[idx.min(sorted.len() - 1)].max(0.0001);
    raw.iter()
        .map(|&level| {
            let norm = (level / reference).clamp(0.0, 1.0).powf(CONTRAST_EXPONENT);
            (norm.clamp(MIN_AMPLITUDE, 1.0) * 1000.0).round() / 1000.0
        })
        .collect()
}

/// Number of samples in one amplitude statistics block (peak + sum of squares).
const BLOCK_SAMPLES: usize = 256;
/// Longest decode time; a longer decode yields a waveform of the beginning of the track.
pub(super) const MAX_DECODE: Duration = Duration::from_secs(60);

/// FFT window size for the spectral seekbar analyser (~46.4 ms at 22,050 Hz, ~21.5 Hz/bin).
const SPECTRAL_FFT_SIZE: usize = 1024;
/// Hop size between consecutive FFT frames (50% overlap).
const SPECTRAL_HOP_SIZE: usize = 512;
/// Logarithmic perceptual compression strength for FFT band energies.
const BAND_LOG_GAMMA: f32 = 12.0;

/// Streaming waveform accumulator. Instead of keeping every sample it stores
/// statistics per block of [`BLOCK_SAMPLES`] samples, so memory does not grow with the track
/// length the way the signal does (2 h at 11 kHz is about 4 MB instead of about 320 MB).
#[derive(Debug, Default)]
pub struct WaveformAccumulator {
    blocks: Vec<(f32, f64, u32)>,
    current: (f32, f64, u32),
}

impl WaveformAccumulator {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, samples: &[f32]) {
        for &s in samples {
            let (max, sum_sq, n) = &mut self.current;
            *max = max.max(s.abs());
            *sum_sq += (s as f64) * (s as f64);
            *n += 1;
            if *n as usize == BLOCK_SAMPLES {
                self.blocks.push(std::mem::take(&mut self.current));
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.blocks.is_empty() && self.current.2 == 0
    }

    /// `count` normalised values in `0.05..=1.0` (loudness-weighted: see [`PEAK_WEIGHT`], [`RMS_WEIGHT`]).
    pub fn finish(mut self, count: usize) -> Vec<f32> {
        if self.current.2 > 0 {
            self.blocks.push(self.current);
        }
        let nb = self.blocks.len();
        let mut peaks = Vec::with_capacity(count);
        for i in 0..count {
            let start = i * nb / count;
            let end = ((i + 1) * nb / count).min(nb);
            if start >= end {
                peaks.push(0.0);
                continue;
            }
            let (mut max_val, mut sum_sq, mut n) = (0.0f32, 0.0f64, 0u64);
            for &(m, s, c) in &self.blocks[start..end] {
                max_val = max_val.max(m);
                sum_sq += s;
                n += c as u64;
            }
            let rms = (sum_sq / n.max(1) as f64).sqrt() as f32;
            peaks.push(PEAK_WEIGHT * max_val + RMS_WEIGHT * rms);
        }
        shape_levels(&peaks)
    }
}

/// Compact per-frame summary produced during streaming FFT decoding.
#[derive(Debug, Clone, Copy, Default)]
struct SpectralFrame {
    peak: f32,
    rms_sq: f32,
    low_sq: f32,
    mid_sq: f32,
    high_sq: f32,
}

/// Raw (not yet shaped) level and `[low, mid, high]` RMS of a run of consecutive frames.
fn pool_frames(frames: &[SpectralFrame]) -> (f32, [f32; 3]) {
    let n = frames.len() as f32;
    let mut max_peak = 0.0f32;
    let mut sum_rms_sq = 0.0f32;
    let mut sum_low_sq = 0.0f32;
    let mut sum_mid_sq = 0.0f32;
    let mut sum_high_sq = 0.0f32;

    for f in frames {
        max_peak = max_peak.max(f.peak);
        sum_rms_sq += f.rms_sq;
        sum_low_sq += f.low_sq;
        sum_mid_sq += f.mid_sq;
        sum_high_sq += f.high_sq;
    }

    let rms = (sum_rms_sq / n).sqrt();
    let spectral_rms = ((sum_low_sq + sum_mid_sq + sum_high_sq) / n).sqrt();
    let level = PEAK_WEIGHT * max_peak + RMS_WEIGHT * rms.max(spectral_rms);
    let bands = [sum_low_sq, sum_mid_sq, sum_high_sq].map(|sum| (sum / n).sqrt());
    (level, bands)
}

/// Scales raw band levels by the loudest one of the track and compresses them logarithmically into
/// `0.0..=1.0`, rounded to 3 decimals.
fn compress_bands(raw: &[[f32; 3]]) -> Vec<[f32; 3]> {
    let max_band = raw.iter().flatten().fold(0.0001f32, |max, &v| max.max(v));
    let log_denom = (1.0 + BAND_LOG_GAMMA).ln();
    raw.iter()
        .map(|bands| {
            bands.map(|v| {
                let ratio = (v / max_band).clamp(0.0, 1.0);
                let compressed = ((1.0 + BAND_LOG_GAMMA * ratio).ln() / log_denom).clamp(0.0, 1.0);
                (compressed * 1000.0).round() / 1000.0
            })
        })
        .collect()
}

/// The waveform at full analysis resolution: one entry per FFT hop (about 43 per second), for views
/// that zoom into a few seconds of the track.
///
/// Frame `i` covers the samples `i * 512 .. i * 512 + 1024` at 22,050 Hz (the last frame may cover
/// fewer), so its centre lies `(i + 1) / frame_rate` seconds into the track. A track of `n` samples
/// has `max(1, n / 512)` frames. A decode that stopped early only has fewer of them: the ones
/// present are still in place.
#[derive(Debug, Clone, PartialEq)]
pub struct WaveformDetail {
    /// Frames per second.
    pub frame_rate: f32,
    /// `[level, low, mid, high]` per frame, each `0..=255` for `0.0..=1.0`. Shaped like the seekbar
    /// overview, but normalised over the frames, so silence has the level 13 (`MIN_AMPLITUDE`).
    pub frames: Vec<[u8; 4]>,
}

/// Both resolutions of the waveform from one decode.
#[derive(Debug)]
pub struct WaveformDecode {
    /// The seekbar overview. An error when decoding stopped early in a track of unknown length, as
    /// the overview cannot be placed then.
    pub waveform: Result<TrackWaveformData, AnalysisError>,
    pub detail: WaveformDetail,
}

/// Streaming STFT/FFT spectral waveform accumulator.
///
/// Computes Hann-windowed radix-2 FFT frames (`SPECTRAL_FFT_SIZE`, 50% overlap) on incoming
/// stereo PCM chunks and stores only one 20-byte summary per frame, keeping memory bounded
/// even for multi-hour tracks. The channels are measured separately and their powers averaged, so
/// sound that is out of phase between them counts in full instead of cancelling.
pub struct SpectralWaveformAccumulator {
    /// First FFT bin of the mid and of the high band.
    mid_start_bin: usize,
    high_start_bin: usize,
    window: Vec<f32>,
    window_energy_norm: f32,
    fft: Transform<f32>,
    ring: Vec<[f32; 2]>,
    frames: Vec<SpectralFrame>,
    sample_rate: u32,
    /// Stereo samples received so far.
    samples: u64,
}

impl SpectralWaveformAccumulator {
    pub fn new(sample_rate: u32) -> Self {
        let window: Vec<f32> = (0..SPECTRAL_FFT_SIZE)
            .map(|i| (0.5 - 0.5 * (2.0 * PI * i as f64 / SPECTRAL_FFT_SIZE as f64).cos()) as f32)
            .collect();
        let window_sq_sum: f32 = window.iter().map(|&w| w * w).sum();
        // Parseval normalisation factor from raw DFT bins to frame RMS energy.
        let window_energy_norm = (SPECTRAL_FFT_SIZE as f32 * window_sq_sum).max(1.0);
        let half = SPECTRAL_FFT_SIZE / 2;
        let hz_per_bin = sample_rate.max(1) as f32 / SPECTRAL_FFT_SIZE as f32;
        let mid_start_bin = ((250.0 / hz_per_bin).round() as usize).clamp(2, half - 1);
        let high_start_bin =
            ((2_500.0 / hz_per_bin).round() as usize).clamp(mid_start_bin + 1, half);
        Self {
            mid_start_bin,
            high_start_bin,
            window,
            window_energy_norm,
            fft: forward_f32(SPECTRAL_FFT_SIZE),
            ring: Vec::with_capacity(SPECTRAL_FFT_SIZE * 2),
            frames: Vec::new(),
            sample_rate: sample_rate.max(1),
            samples: 0,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.samples == 0
    }

    pub fn push(&mut self, samples: &[[f32; 2]]) {
        if samples.is_empty() {
            return;
        }
        self.samples += samples.len() as u64;
        self.ring.extend_from_slice(samples);

        let mut consumed = 0usize;
        while self.ring.len() - consumed >= SPECTRAL_FFT_SIZE {
            self.analyze_window(consumed, SPECTRAL_FFT_SIZE);
            consumed += SPECTRAL_HOP_SIZE;
        }
        if consumed > 0 {
            self.ring.drain(..consumed);
        }
    }

    fn analyze_window(&mut self, start: usize, len: usize) {
        let valid_len = len.min(SPECTRAL_FFT_SIZE);
        let slice = &self.ring[start..start + valid_len];

        let mut peak = 0.0f32;
        let mut sum_sq = 0.0f32;
        for &[left, right] in slice {
            peak = peak.max(left.abs()).max(right.abs());
            sum_sq += left * left + right * right;
        }
        let rms_sq = sum_sq / (2 * valid_len.max(1)) as f32;

        // Both channels share one transform: left is the real part, right the imaginary part.
        self.fft.buffer.fill(Complex::default());
        for ((slot, &[left, right]), &w) in self.fft.buffer.iter_mut().zip(slice).zip(&self.window)
        {
            *slot = Complex::new(left * w, right * w);
        }
        self.fft.run();

        // A bin and its mirror image together hold twice the power of both channels, and the positive
        // bins (without DC and Nyquist) half of a real signal: a half gives the mean channel power.
        let spectrum = &self.fft.buffer;
        let power = |bins: Range<usize>| {
            let sum: f32 = bins
                .map(|bin| spectrum[bin].norm_sqr() + spectrum[SPECTRAL_FFT_SIZE - bin].norm_sqr())
                .sum();
            0.5 * sum / self.window_energy_norm
        };
        let frame = SpectralFrame {
            peak,
            rms_sq,
            low_sq: power(1..self.mid_start_bin),
            mid_sq: power(self.mid_start_bin..self.high_start_bin),
            high_sq: power(self.high_start_bin..SPECTRAL_FFT_SIZE / 2),
        };
        self.frames.push(frame);
    }

    /// Turns the samples left over after the last full window (or a track shorter than one window)
    /// into a final frame. Does nothing the second time.
    fn flush_tail(&mut self) {
        if !self.ring.is_empty()
            && (self.frames.is_empty() || self.ring.len() >= SPECTRAL_HOP_SIZE / 2)
        {
            let rem = self.ring.len().min(SPECTRAL_FFT_SIZE);
            self.analyze_window(0, rem);
        }
        self.ring.clear();
    }

    /// Every frame on its own, shaped like the overview. Call it once all samples are in.
    pub fn detail(&mut self) -> WaveformDetail {
        self.flush_tail();
        let (raw_levels, raw_bands): (Vec<f32>, Vec<[f32; 3]>) = self
            .frames
            .iter()
            .map(|frame| pool_frames(std::slice::from_ref(frame)))
            .unzip();
        let frames = shape_levels(&raw_levels)
            .into_iter()
            .zip(compress_bands(&raw_bands))
            .map(|(level, [low, mid, high])| {
                [level, low, mid, high].map(|v| (v * 255.0).round() as u8)
            })
            .collect();
        WaveformDetail {
            frame_rate: self.sample_rate as f32 / SPECTRAL_HOP_SIZE as f32,
            frames,
        }
    }

    /// Like [`Self::finish`] for a decode that stopped early: the audio fills only its share of the
    /// `count` buckets, so the wave stays aligned with the playhead, and the rest is empty.
    /// `None` when the track's length is unknown and the wave cannot be placed.
    pub fn finish_partial(
        self,
        count: usize,
        track_id: Option<i64>,
        track_length: Option<Duration>,
    ) -> Option<TrackWaveformData> {
        let total = track_length.filter(|length| !length.is_zero())?;
        let decoded = self.samples as f64 / f64::from(self.sample_rate);
        let share = decoded / total.as_secs_f64();
        let filled = ((share * count as f64).round() as usize).clamp(count.min(1), count);
        let mut data = self.finish(filled, track_id);
        data.sample_count = count;
        data.peaks.resize(count, MIN_AMPLITUDE);
        data.bands.resize(count, [0.0; 3]);
        data.partial = filled < count;
        Some(data)
    }

    /// Aggregates all streamed FFT frames into `count` seekbar buckets.
    pub fn finish(mut self, count: usize, track_id: Option<i64>) -> TrackWaveformData {
        if count == 0 {
            return TrackWaveformData {
                track_id,
                sample_count: 0,
                peaks: Vec::new(),
                bands: Vec::new(),
                analyzer_version: WAVEFORM_ANALYZER_VERSION.to_string(),
                partial: false,
            };
        }

        self.flush_tail();
        let nf = self.frames.len();
        if nf == 0 {
            return TrackWaveformData {
                track_id,
                sample_count: count,
                peaks: vec![0.05; count],
                bands: vec![[0.0, 0.0, 0.0]; count],
                analyzer_version: WAVEFORM_ANALYZER_VERSION.to_string(),
                partial: false,
            };
        }

        let (raw_peaks, raw_bands): (Vec<f32>, Vec<[f32; 3]>) = (0..count)
            .map(|i| {
                let start = i * nf / count;
                // A track shorter than `count` frames repeats them.
                let end = ((i + 1) * nf / count).max(start + 1);
                pool_frames(&self.frames[start..end])
            })
            .unzip();
        let peaks = shape_levels(&raw_peaks);
        let bands = compress_bands(&raw_bands);

        TrackWaveformData {
            track_id,
            sample_count: count,
            peaks,
            bands,
            analyzer_version: WAVEFORM_ANALYZER_VERSION.to_string(),
            partial: false,
        }
    }
}

/// Extracts the normalised amplitude peaks and 3-band FFT spectral energy (`[low, mid, high]`) across
/// the whole track, in `count` seekbar buckets and at full resolution.
pub fn extract_track_waveform_spectrum(
    uri_or_path: &str,
    count: usize,
    track_id: Option<i64>,
) -> Result<WaveformDecode, AnalysisError> {
    let session = DecodeSession::open(uri_or_path, ANALYSIS_SAMPLE_RATE, 2)?;
    let mut acc = SpectralWaveformAccumulator::new(ANALYSIS_SAMPLE_RATE);
    let end = session.run(MAX_DECODE, |chunk| {
        acc.push(chunk.as_chunks().0);
        true
    });
    if acc.is_empty() {
        return Err(match end {
            DecodeEnd::Failed(e) => format!("Failed to decode the track: {e}").into(),
            _ => "No audio samples to build the spectral waveform from".into(),
        });
    }
    Ok(finish_decode(acc, &end, &session, count, track_id))
}

/// The waveform of a decode that produced samples, complete or not.
pub(super) fn finish_decode(
    mut acc: SpectralWaveformAccumulator,
    end: &DecodeEnd,
    session: &DecodeSession,
    count: usize,
    track_id: Option<i64>,
) -> WaveformDecode {
    let detail = acc.detail();
    if *end == DecodeEnd::Eos {
        return WaveformDecode {
            waveform: Ok(acc.finish(count, track_id)),
            detail,
        };
    }
    tracing::warn!("Waveform decode stopped early ({end:?}), partial waveform");
    let waveform = acc
        .finish_partial(count, track_id, session.duration())
        .ok_or_else(|| {
            AnalysisError::from(format!(
                "Decoding stopped part-way through a track of unknown length: {end:?}"
            ))
        });
    WaveformDecode { waveform, detail }
}
