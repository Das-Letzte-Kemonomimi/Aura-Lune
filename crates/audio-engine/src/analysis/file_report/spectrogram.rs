//! Spectrogram of a whole track, plus what its average spectrum tells: tone balance and cutoff.

use super::cutoff::find_cutoff;
use crate::fft::{Transform, forward_f32, hann_window};
use domain::audio_report::{SpectralCutoff, ToneBalance, TrackSpectrogram, power_ratio_db};
use rustfft::num_complex::Complex;

/// FFT length at 48 kHz; it grows with the sample rate, so a bin stays about 6 Hz wide.
const FFT_SIZE_AT_48K: u64 = 8192;
const MIN_FFT_SIZE: u64 = 1024;
const MAX_FFT_SIZE: u64 = 65_536;
/// Frequency rows of the picture.
const ROWS: usize = 256;
/// At this many columns neighbours are merged, so a picture has 512 to 1024 of them.
const MAX_COLUMNS: usize = 1024;
const MIN_HZ: f64 = 20.0;
const FLOOR_DB: f64 = -120.0;

const BASS_HZ: f64 = 250.0;
const TREBLE_HZ: f64 = 4_000.0;
const AUDIBLE_HZ: f64 = 20_000.0;

/// Which bins a row shows.
#[derive(Clone, Copy)]
enum Row {
    /// The strongest of several bins.
    Peak { from: usize, to: usize },
    /// A point between bin `from` and the next, where rows are narrower than bins.
    Between { from: usize, weight: f32 },
}

/// One picture: rows of power, column after column.
#[derive(Clone)]
struct Plane {
    current: [f32; ROWS],
    columns: Vec<f32>,
}

impl Plane {
    fn new() -> Self {
        Self {
            current: [0.0; ROWS],
            columns: Vec::with_capacity(MAX_COLUMNS * ROWS),
        }
    }

    fn add(&mut self, rows: &[Row], power: &[f32]) {
        for (cell, row) in self.current.iter_mut().zip(rows) {
            *cell += match *row {
                Row::Peak { from, to } => power[from..to].iter().fold(0.0, |a: f32, &b| a.max(b)),
                Row::Between { from, weight } => {
                    power[from] * (1.0 - weight) + power[from + 1] * weight
                }
            };
        }
    }

    fn close_column(&mut self, frames: usize) {
        let scale = 1.0 / frames as f32;
        self.columns.extend(self.current.iter().map(|p| p * scale));
        self.current = [0.0; ROWS];
    }

    /// Replaces every two columns by their mean.
    fn halve(&mut self) {
        let columns = self.columns.len() / ROWS;
        for target in 0..columns / 2 {
            for row in 0..ROWS {
                let left = self.columns[target * 2 * ROWS + row];
                let right = self.columns[(target * 2 + 1) * ROWS + row];
                self.columns[target * ROWS + row] = (left + right) / 2.0;
            }
        }
        self.columns.truncate(columns / 2 * ROWS);
    }

    fn into_bytes(self) -> Vec<u8> {
        self.columns
            .into_iter()
            .map(|power| {
                let db = 10.0 * f64::from(power).log10();
                // Silence is minus infinity, which clamps to the floor.
                ((db.clamp(FLOOR_DB, 0.0) - FLOOR_DB) / -FLOOR_DB * 255.0).round() as u8
            })
            .collect()
    }
}

pub(super) struct SpectrogramBuilder {
    rate: u32,
    hop: usize,
    window: Vec<f32>,
    /// Brings the power of a full-scale sine to 1.
    power_scale: f32,
    fft: Transform<f32>,
    /// Samples waiting for a full window, per channel.
    waiting: Vec<Vec<f32>>,
    /// Power of every bin in the two channels that share a transform.
    powers: [Vec<f32>; 2],
    mean_power: Vec<f32>,
    rows: Vec<Row>,
    /// All channels first, then the front pair.
    planes: Vec<Plane>,
    frames_per_column: usize,
    frames_in_column: usize,
    frames: usize,
    /// Sum of the mean power of every bin over the track.
    average: Vec<f64>,
}

pub(super) struct SpectrumTotals {
    pub(super) spectrogram: TrackSpectrogram,
    pub(super) tone: ToneBalance,
    pub(super) cutoff: Option<SpectralCutoff>,
}

fn fft_size(rate: u32) -> usize {
    (u64::from(rate) * FFT_SIZE_AT_48K)
        .div_ceil(48_000)
        .next_power_of_two()
        .clamp(MIN_FFT_SIZE, MAX_FFT_SIZE) as usize
}

fn row_layout(rate: u32, bins: usize, hz_per_bin: f64) -> Vec<Row> {
    let octaves = f64::from(rate) / 2.0 / MIN_HZ;
    let bin_at = |edge: f64| MIN_HZ * octaves.powf(edge / ROWS as f64) / hz_per_bin;
    (0..ROWS)
        .map(|row| {
            let from = bin_at(row as f64).ceil() as usize;
            let to = (bin_at((row + 1) as f64).ceil() as usize).min(bins);
            if to > from {
                return Row::Peak { from, to };
            }
            let centre = bin_at(row as f64 + 0.5).clamp(0.0, (bins - 2) as f64);
            Row::Between {
                from: centre as usize,
                weight: centre.fract() as f32,
            }
        })
        .collect()
}

impl SpectrogramBuilder {
    pub(super) fn new(rate: u32, channels: usize) -> Self {
        let size = fft_size(rate);
        let window = hann_window(size);
        let sum: f32 = window.iter().sum();
        let bins = size / 2 + 1;
        let planes = if channels >= 2 { 3 } else { 1 };
        Self {
            rate,
            hop: size / 2,
            window,
            power_scale: (2.0 / sum).powi(2),
            fft: forward_f32(size),
            waiting: vec![Vec::with_capacity(size * 2); channels],
            powers: [vec![0.0; bins], vec![0.0; bins]],
            mean_power: vec![0.0; bins],
            rows: row_layout(rate, bins, f64::from(rate) / size as f64),
            planes: vec![Plane::new(); planes],
            frames_per_column: 1,
            frames_in_column: 0,
            frames: 0,
            average: vec![0.0; bins],
        }
    }

    pub(super) fn push(&mut self, samples: &[f32]) {
        let channels = self.waiting.len();
        for (index, waiting) in self.waiting.iter_mut().enumerate() {
            waiting.extend(samples.iter().skip(index).step_by(channels));
        }
        let size = self.window.len();
        let mut start = 0;
        while self.waiting[0].len() - start >= size {
            self.analyse_frame(start, size);
            start += self.hop;
        }
        if start > 0 {
            for waiting in &mut self.waiting {
                waiting.drain(..start);
            }
        }
    }

    fn analyse_frame(&mut self, start: usize, len: usize) {
        self.mean_power.fill(0.0);
        let share = 1.0 / self.waiting.len() as f32;
        let [first, second] = &mut self.powers;
        // Two channels at a time: one as the real part of the transform, one as the imaginary part.
        for (index, pair) in self.waiting.chunks(2).enumerate() {
            self.fft.buffer.fill(Complex::default());
            for (channel, waiting) in pair.iter().enumerate() {
                let samples = &waiting[start..start + len];
                // A constant offset would leak into the lowest bins.
                let mean = samples.iter().sum::<f32>() / len.max(1) as f32;
                let slots = self.fft.buffer.iter_mut();
                for ((slot, &sample), &w) in slots.zip(samples).zip(&self.window) {
                    let value = (sample - mean) * w;
                    match channel {
                        0 => slot.re = value,
                        _ => slot.im = value,
                    }
                }
            }
            self.fft.run();
            let sums = first.iter_mut().zip(second.iter_mut());
            for (bin, ((first, second), mean)) in sums.zip(&mut self.mean_power).enumerate() {
                [*first, *second] = self.fft.pair_powers(bin).map(|p| p * self.power_scale);
                *mean += (*first + *second) * share;
            }
            for (offset, powers) in [&*first, &*second].into_iter().enumerate() {
                if let Some(plane) = self.planes.get_mut(index * 2 + offset + 1) {
                    plane.add(&self.rows, powers);
                }
            }
        }
        // Mean power rather than a mono mix, where opposite channels would cancel out.
        self.planes[0].add(&self.rows, &self.mean_power);
        for (sum, &power) in self.average.iter_mut().zip(&self.mean_power) {
            *sum += f64::from(power);
        }
        self.frames += 1;
        self.frames_in_column += 1;
        if self.frames_in_column == self.frames_per_column {
            self.close_column();
        }
    }

    fn close_column(&mut self) {
        for plane in &mut self.planes {
            plane.close_column(self.frames_in_column);
        }
        self.frames_in_column = 0;
        if self.planes[0].columns.len() == MAX_COLUMNS * ROWS {
            self.planes.iter_mut().for_each(Plane::halve);
            self.frames_per_column *= 2;
        }
    }

    pub(super) fn finish(mut self) -> SpectrumTotals {
        // What the last full window did not reach; half a window of it was already seen.
        let rest = self.waiting[0].len();
        if rest > self.hop || (self.frames == 0 && rest > 0) {
            self.analyse_frame(0, rest);
        }
        if self.frames_in_column > 0 {
            self.close_column();
        }
        let hz_per_bin = f64::from(self.rate) / self.window.len() as f64;
        let mut planes = self.planes.into_iter().map(Plane::into_bytes);
        let all = planes.next().unwrap_or_default();
        SpectrumTotals {
            tone: tone_balance(&self.average, hz_per_bin),
            cutoff: find_cutoff(&self.average, hz_per_bin),
            spectrogram: TrackSpectrogram {
                columns: all.len() / ROWS,
                rows: ROWS,
                column_ms: (self.frames_per_column * self.hop) as f64 * 1000.0
                    / f64::from(self.rate),
                min_hz: MIN_HZ,
                max_hz: f64::from(self.rate) / 2.0,
                floor_db: FLOOR_DB,
                all,
                front: planes.collect(),
            },
        }
    }
}

fn tone_balance(average: &[f64], hz_per_bin: f64) -> ToneBalance {
    let energy = |from_hz: f64, to_hz: f64| {
        average
            .iter()
            .enumerate()
            .skip(1)
            .filter(|(bin, _)| (from_hz..to_hz).contains(&(*bin as f64 * hz_per_bin)))
            .map(|(_, power)| power)
            .sum::<f64>()
    };
    let audible = energy(MIN_HZ, AUDIBLE_HZ);
    let level = |from_hz, to_hz| power_ratio_db(energy(from_hz, to_hz), audible);
    ToneBalance {
        subsonic_db: level(0.0, MIN_HZ),
        bass_db: level(MIN_HZ, BASS_HZ),
        mid_db: level(BASS_HZ, TREBLE_HZ),
        treble_db: level(TREBLE_HZ, AUDIBLE_HZ),
    }
}
