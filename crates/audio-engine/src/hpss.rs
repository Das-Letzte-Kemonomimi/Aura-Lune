//! Spectral Harmonic-Percussive source separation (HPSS)
//! combined with stereo panorama decomposition (stereo azimuth / pan-based separation).
//!
//! Replaces simple crossover filters (biquad EQ crossover) with analysis
//! in the time-frequency domain (short-time Fourier transform).
//! Keeps percussive transients (kick, snare, cymbals) across the full
//! frequency range, and the stems always sum to exactly 100% of the input.

use crate::fft::{Transform, forward_f32, inverse_f32};
use rustfft::num_complex::Complex;
use std::f32::consts::PI;
use std::ops::Range;

const FFT_SIZE: usize = 2048;
/// 75% overlap for the Hann window.
const HOP_SIZE: usize = 512;
const NUM_BINS: usize = FFT_SIZE / 2 + 1;
/// Time radius (harmonics): 7 frames ≈ ±81 ms at hop 512 and 44.1 kHz.
const R_TIME: usize = 7;
/// Frequency radius (percussion): 7 bins ≈ ±151 Hz at 21.5 Hz/bin.
const R_FREQ: usize = 7;
/// Frames kept while masking: as many as the harmonic median reaches.
const RING: usize = 2 * R_TIME + 1;
/// Sum of squares of the Hann window at 75% overlap.
const WINDOW_OVERLAP_GAIN: f32 = 1.5;

pub struct StereoStems {
    pub vocals: (Vec<f32>, Vec<f32>),
    pub drums: (Vec<f32>, Vec<f32>),
    pub bass: (Vec<f32>, Vec<f32>),
    pub other: (Vec<f32>, Vec<f32>),
}

/// Fast median for small slices.
#[inline]
fn quick_median(values: &mut [f32]) -> f32 {
    let len = values.len();
    if len == 0 {
        return 0.0;
    }
    if len == 1 {
        return values[0];
    }
    let mid = len / 2;
    values.select_nth_unstable_by(mid, |a, b| {
        a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal)
    });
    values[mid]
}

/// One channel of the last analysed frames.
struct ChannelRing {
    /// Complex bins, one row per slot of the ring.
    bins: Vec<Complex<f32>>,
    /// Magnitudes, one row per slot: the percussive median runs along such a row.
    by_frame: Vec<f32>,
    /// The same magnitudes, one row of [`RING`] slots per bin: the harmonic median runs along
    /// time, and this keeps its values next to each other.
    by_bin: Vec<f32>,
}

impl ChannelRing {
    fn new() -> Self {
        Self {
            bins: vec![Complex::default(); RING * NUM_BINS],
            by_frame: vec![0.0; RING * NUM_BINS],
            by_bin: vec![0.0; RING * NUM_BINS],
        }
    }

    fn set(&mut self, slot: usize, k: usize, value: Complex<f32>) {
        let magnitude = value.norm_sqr().sqrt();
        self.bins[slot * NUM_BINS + k] = value;
        self.by_frame[slot * NUM_BINS + k] = magnitude;
        self.by_bin[k * RING + slot] = magnitude;
    }

    fn frame(&self, slot: usize) -> (&[Complex<f32>], &[f32]) {
        let row = slot * NUM_BINS..(slot + 1) * NUM_BINS;
        (&self.bins[row.clone()], &self.by_frame[row])
    }

    /// Median over the frames `frames` around the current one, at bin `k`.
    fn harmonic_median(&self, k: usize, frames: &Range<usize>) -> f32 {
        let row = &self.by_bin[k * RING..(k + 1) * RING];
        let mut values = [0.0f32; RING];
        if frames.len() == RING {
            values.copy_from_slice(row);
        } else {
            for (value, frame) in values.iter_mut().zip(frames.clone()) {
                *value = row[frame % RING];
            }
        }
        quick_median(&mut values[..frames.len()])
    }
}

/// Median over the bins around `k` in one frame.
fn percussive_median(magnitudes: &[f32], k: usize) -> f32 {
    let around = &magnitudes[k.saturating_sub(R_FREQ)..(k + R_FREQ + 1).min(NUM_BINS)];
    let mut values = [0.0f32; 2 * R_FREQ + 1];
    let values = &mut values[..around.len()];
    values.copy_from_slice(around);
    quick_median(values)
}

/// Analyses one windowed frame of both channels with a single FFT: left goes in as the real part
/// and right as the imaginary part, and the symmetry of real signals tells them apart again.
fn analyze_frame(
    left: &[f32],
    right: &[f32],
    window: &[f32],
    fft: &mut Transform<f32>,
    slot: usize,
    (ring_l, ring_r): (&mut ChannelRing, &mut ChannelRing),
) {
    for (((value, &l), &r), &w) in fft.buffer.iter_mut().zip(left).zip(right).zip(window) {
        *value = Complex::new(l * w, r * w);
    }
    fft.run();
    for k in 0..NUM_BINS {
        let a = fft.buffer[k];
        let b = fft.buffer[(FFT_SIZE - k) % FFT_SIZE].conj();
        let (sum, difference) = ((a + b) * 0.5, (a - b) * 0.5);
        ring_l.set(slot, k, sum);
        // Divided by i.
        ring_r.set(slot, k, Complex::new(difference.im, -difference.re));
    }
}

/// Reconstructs one masked frame (`gain[k] · X[k]`) of both channels with a single inverse FFT
/// (the inverse of [`analyze_frame`]) and adds it to the output. `window` includes the scaling.
fn synth_frame(
    (gain_l, gain_r): (&[f32], &[f32]),
    (bins_l, bins_r): (&[Complex<f32>], &[Complex<f32>]),
    window: &[f32],
    fft: &mut Transform<f32>,
    (out_l, out_r): (&mut [f32], &mut [f32]),
) {
    for k in 0..NUM_BINS {
        let l = bins_l[k] * gain_l[k];
        let r = bins_r[k] * gain_r[k];
        // l + i·r, and conj(l) + i·conj(r) for the mirrored bin.
        fft.buffer[k] = Complex::new(l.re - r.im, l.im + r.re);
        if k > 0 && k < NUM_BINS - 1 {
            fft.buffer[FFT_SIZE - k] = Complex::new(l.re + r.im, r.re - l.im);
        }
    }
    fft.run();
    for (((value, &w), l), r) in fft.buffer.iter().zip(window).zip(out_l).zip(out_r) {
        *l += value.re * w;
        *r += value.im * w;
    }
}

/// Runs the HPSS and stereo-panorama separation on a pair of L/R sample buffers.
///
/// Takes the input by value: "other" is computed in place in the input buffers, so the input is
/// never held next to all eight output signals.
///
/// The harmonic median needs only ±`R_TIME` neighbouring frames, so the spectrum is computed
/// into a ring buffer of `2·R_TIME + 1` frames, and every frame is masked and
/// resynthesised right away (overlap-add). Memory beyond the output signals is constant; previously
/// 16 full spectrogram matrices took about 1.7 GB for a 5-minute track.
///
/// Every stem is a real-valued mask applied to the mixture spectrum, so it is resynthesised as
/// `gain · X` (no `atan2` / `sin` / `cos` round trip through polar form). "Other" is the exact
/// residual `input − vocals − drums − bass` in the time domain, so it needs no ISTFT of its own
/// and the four stems always sum to the input.
pub fn separate_stereo_hpss<F>(
    mut left: Vec<f32>,
    mut right: Vec<f32>,
    sample_rate: u32,
    mut progress_cb: Option<&mut F>,
) -> StereoStems
where
    F: FnMut(f32, &str) + ?Sized,
{
    const EPS: f32 = 1e-6;

    let n_samples = left.len().min(right.len());
    if n_samples < FFT_SIZE {
        // Fallback for very short signals
        return StereoStems {
            vocals: (left, right),
            drums: (vec![0.0; n_samples], vec![0.0; n_samples]),
            bass: (vec![0.0; n_samples], vec![0.0; n_samples]),
            other: (vec![0.0; n_samples], vec![0.0; n_samples]),
        };
    }

    let mut report = |p: f32, msg: &str| {
        if let Some(cb) = progress_cb.as_mut() {
            cb(p, msg);
        }
    };
    report(0.35, "STFT: time-frequency analysis (Hann 2048/512)...");

    let window: Vec<f32> = (0..FFT_SIZE)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * (i as f32) / (FFT_SIZE as f32)).cos()))
        .collect();
    let num_frames = (n_samples - FFT_SIZE) / HOP_SIZE + 1;
    // The inverse FFT is not scaled, so its factor is folded in here too.
    let synthesis_window: Vec<f32> = window
        .iter()
        .map(|w| w / (WINDOW_OVERLAP_GAIN * FFT_SIZE as f32))
        .collect();

    let hz_per_bin = (sample_rate as f32) / (FFT_SIZE as f32);
    let bass_cutoff_bin = ((220.0 / hz_per_bin).round() as usize).min(NUM_BINS - 1);
    let vocal_low_bin = ((160.0 / hz_per_bin).round() as usize).min(NUM_BINS - 1);
    let vocal_high_bin = ((7500.0 / hz_per_bin).round() as usize).min(NUM_BINS - 1);

    let (mut ring_l, mut ring_r) = (ChannelRing::new(), ChannelRing::new());
    let mut forward = forward_f32(FFT_SIZE);
    let mut inverse = inverse_f32(FFT_SIZE);
    let mut computed = 0usize; // number of frames already analysed

    // Per-bin spectral gains of the current frame: [vocals, drums, bass] × [L, R].
    let mut stem_gain = vec![vec![0.0f32; NUM_BINS]; 6];
    let mut rec: Vec<Vec<f32>> = (0..6).map(|_| vec![0.0f32; n_samples]).collect();

    let mut next_report = 1usize;
    for f in 0..num_frames {
        // Analyse frames up to f + R_TIME (overwrites the slots of frames < f - R_TIME, no longer needed).
        let f_end = (f + R_TIME + 1).min(num_frames);
        while computed < f_end {
            let samples = computed * HOP_SIZE..computed * HOP_SIZE + FFT_SIZE;
            analyze_frame(
                &left[samples.clone()],
                &right[samples],
                &window,
                &mut forward,
                computed % RING,
                (&mut ring_l, &mut ring_r),
            );
            computed += 1;
        }
        let around = f.saturating_sub(R_TIME)..f_end;
        let (bins_l, mag_l) = ring_l.frame(f % RING);
        let (bins_r, mag_r) = ring_r.frame(f % RING);

        for k in 0..NUM_BINS {
            // Medians: harmonic along time (horizontal), percussive along frequency (vertical).
            let h_l = ring_l.harmonic_median(k, &around);
            let p_l = percussive_median(mag_l, k);
            let h_r = ring_r.harmonic_median(k, &around);
            let p_r = percussive_median(mag_r, k);

            let m_l = mag_l[k];
            let m_r = mag_r[k];

            // HPSS Wiener masks (squared for a crisper separation)
            let mask_perc_l = (p_l * p_l) / (p_l * p_l + h_l * h_l + EPS);
            let mask_harm_l = 1.0 - mask_perc_l;
            let mask_perc_r = (p_r * p_r) / (p_r * p_r + h_r * h_r + EPS);
            let mask_harm_r = 1.0 - mask_perc_r;

            // Panorama: 0.0 = dead centre, 1.0 = hard-panned
            let diff = (m_l - m_r).abs();
            let sum = m_l + m_r + EPS;
            let pan_side = (diff / sum).min(1.0);
            let pan_center = (1.0 - 1.6 * pan_side).clamp(0.0, 1.0);

            // Each stem's magnitude is `m × gain`; the gains below are those masks without `m`.
            // 1. DRUMS: every percussive component across the full range
            let (drums_l, drums_r) = (mask_perc_l, mask_perc_r);

            // 2. BASS: centred harmonics below 220 Hz
            let (bass_l, bass_r) = if k <= bass_cutoff_bin {
                let bass_weight = (1.0 - (k as f32 / bass_cutoff_bin as f32).powi(2)).max(0.0);
                let bass_mask = bass_weight * (0.3 + 0.7 * pan_center);
                (mask_harm_l * bass_mask, mask_harm_r * bass_mask)
            } else {
                (0.0, 0.0)
            };

            // 3. VOCALS: centred harmonics in the 160 Hz – 7.5 kHz band
            let in_vocal_band = (vocal_low_bin..=vocal_high_bin).contains(&k);
            let (vocals_l, vocals_r) = if in_vocal_band && pan_center > 0.0 {
                let vocal_mask = pan_center.powf(1.2);
                (
                    (mask_harm_l - bass_l) * vocal_mask,
                    (mask_harm_r - bass_r) * vocal_mask,
                )
            } else {
                (0.0, 0.0)
            };

            // 4. OTHER (guitars, keys, synths, reverb, panned backing vocals) is the time-domain
            // residual below.
            for (gain, v) in stem_gain
                .iter_mut()
                .zip([vocals_l, vocals_r, drums_l, drums_r, bass_l, bass_r])
            {
                gain[k] = v;
            }
        }

        // Frame reconstruction (ISTFT + overlap-add) for every stem.
        let offset = f * HOP_SIZE;
        for (gain, out) in stem_gain
            .as_chunks::<2>()
            .0
            .iter()
            .zip(rec.as_chunks_mut::<2>().0)
        {
            let [out_l, out_r] = out;
            synth_frame(
                (&gain[0], &gain[1]),
                (bins_l, bins_r),
                &synthesis_window,
                &mut inverse,
                (
                    &mut out_l[offset..offset + FFT_SIZE],
                    &mut out_r[offset..offset + FFT_SIZE],
                ),
            );
        }

        // Progress uses the same stages as before (medians → masks → reconstruction).
        if next_report <= 2 && f + 1 >= num_frames * next_report / 3 {
            if next_report == 1 {
                report(0.50, "HPSS: median filtering (harmonics vs transients)...");
            } else {
                report(
                    0.65,
                    "Source separation: stereo panorama and mask decomposition...",
                );
            }
            next_report += 1;
        }
    }

    report(
        0.80,
        "ISTFT: overlap-add reconstruction of the full stereo signal...",
    );

    let mut rec = rec.into_iter();
    let mut take = || rec.next().unwrap_or_default();
    let (vocals_l, vocals_r) = (take(), take());
    let (drums_l, drums_r) = (take(), take());
    let (bass_l, bass_r) = (take(), take());

    // 5. OTHER: the exact residual, so the stems sum to the original (in the input buffers).
    let residual = |input: &mut Vec<f32>, v: &[f32], d: &[f32], b: &[f32]| {
        input.truncate(n_samples);
        for (i, s) in input.iter_mut().enumerate() {
            *s = (*s - (v[i] + d[i] + b[i])).clamp(-1.0, 1.0);
        }
    };
    residual(&mut left, &vocals_l, &drums_l, &bass_l);
    residual(&mut right, &vocals_r, &drums_r, &bass_r);
    let (other_l, other_r) = (left, right);

    StereoStems {
        vocals: (vocals_l, vocals_r),
        drums: (drums_l, drums_r),
        bass: (bass_l, bass_r),
        other: (other_l, other_r),
    }
}

#[cfg(test)]
#[path = "hpss_test.rs"]
mod tests;
