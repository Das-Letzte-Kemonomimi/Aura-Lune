//! Tempo detection (onset-envelope autocorrelation) and key detection (Krumhansl-Schmuckler).

use super::*;
use crate::{AnalysisError, tag_file};
use lofty::file::TaggedFile;
use lofty::tag::{ItemKey, Tag};
use std::f64::consts::PI;
use std::sync::LazyLock;

/// How much of a track is decoded to find its tempo and key.
const SNIPPET_SECS: f64 = 70.0;
/// Shown when a track has no tempo that can be measured.
const FALLBACK_BPM: f64 = 128.0;

/// Like [`find_bpm`], with a placeholder when there is no tempo to find.
pub fn detect_bpm_from_samples(samples: &[f32], sample_rate: f64) -> f64 {
    find_bpm(samples, sample_rate).unwrap_or(FALLBACK_BPM)
}

/// The part worth analysing: at most 45 s after the intro. The intro is the first 20 s of a signal
/// that is at least 45 s long, otherwise the first 15%.
fn after_intro(samples: &[f32], sample_rate: f64) -> &[f32] {
    let longest = (45.0 * sample_rate) as usize;
    let skip = if samples.len() >= longest {
        (20.0 * sample_rate) as usize
    } else {
        (samples.len() as f64 * 0.15) as usize
    };
    &samples[skip..(skip + longest).min(samples.len())]
}

/// Finds the BPM from the autocorrelation of the energy onset envelope of an audio signal.
/// `None` when it is too short or has no onsets.
pub fn find_bpm(samples: &[f32], sample_rate: f64) -> Option<f64> {
    const HOP_SIZE: usize = 512;
    /// Hops on either side of the moving average.
    const AVERAGE_RADIUS: usize = 15;
    const BPM_RANGE: (f64, f64) = (65.0, 185.0);

    if samples.len() < 2048 {
        return None;
    }
    let hops_per_sec = sample_rate / HOP_SIZE as f64;
    let hops = after_intro(samples, sample_rate).as_chunks::<HOP_SIZE>().0;
    if hops.len() < 30 {
        return None;
    }

    // 1. RMS energy envelope, and its rises (the onsets)
    let energy: Vec<f64> = hops
        .iter()
        .map(|hop| {
            let sum_sq: f64 = hop.iter().map(|&s| (s as f64) * (s as f64)).sum();
            (sum_sq / HOP_SIZE as f64).sqrt()
        })
        .collect();
    let rises = energy.windows(2).map(|pair| (pair[1] - pair[0]).max(0.0));
    let onset: Vec<f64> = std::iter::once(0.0).chain(rises).collect();

    // 2. Remove the DC component (local moving average)
    let onset: Vec<f64> = (0..onset.len())
        .map(|i| {
            let end = (i + AVERAGE_RADIUS + 1).min(onset.len());
            let around = &onset[i.saturating_sub(AVERAGE_RADIUS)..end];
            (onset[i] - around.iter().sum::<f64>() / around.len() as f64).max(0.0)
        })
        .collect();

    // 3. Autocorrelation over the tempo range
    let lag_min = ((60.0 / BPM_RANGE.1) * hops_per_sec).round() as usize;
    let lag_max = ((60.0 / BPM_RANGE.0) * hops_per_sec).round() as usize;
    let mut correlation = vec![0.0; lag_max + 2];
    for lag in lag_min..=lag_max.min(onset.len() - 1) {
        correlation[lag] = onset.iter().zip(&onset[lag..]).map(|(a, b)| a * b).sum();
    }
    let (best_lag, best) = first_max(correlation.iter().copied());
    if best <= 0.0 || best_lag <= 1 {
        return None;
    }

    // 4. The tempo at the peak, unless half the lag (the doubled tempo) is nearly as strong
    let tempo_at = |lag: usize| 60.0 * hops_per_sec / peak_position(&correlation, lag);
    let half_lag = best_lag / 2;
    let mut bpm = if half_lag >= lag_min && correlation[half_lag] >= 0.70 * best {
        tempo_at(half_lag)
    } else {
        let bpm = tempo_at(best_lag);
        if bpm < 85.0 { bpm * 2.0 } else { bpm }
    };

    // Octave correction: the standard track tempo range [75 .. 185]
    while bpm < 75.0 {
        bpm *= 2.0;
    }
    while bpm > 185.0 {
        bpm /= 2.0;
    }

    Some((bpm * 10.0).round() / 10.0)
}

/// Parabolic interpolation around the peak at `lag`.
fn peak_position(correlation: &[f64], lag: usize) -> f64 {
    let [before, peak, after] = [lag - 1, lag, lag + 1].map(|i| correlation[i]);
    let curvature = 2.0 * (before - 2.0 * peak + after);
    let shift = if curvature.abs() > 1e-6 {
        (before - after) / curvature
    } else {
        0.0
    };
    (lag as f64 + shift).max(1.0)
}

/// STFT window of the key detection.
const KEY_FRAME_SIZE: usize = 4096;
const KEY_HOP_SIZE: usize = 2048;

/// The probe tables (about 1.4 MB) for the rate every track is analysed at.
static ANALYSIS_KEY_PROBES: LazyLock<[Vec<KeyProbe>; 12]> =
    LazyLock::new(|| key_probe_tables(f64::from(ANALYSIS_SAMPLE_RATE)));

/// Like [`find_key`], with C major when there is no key to find.
pub fn detect_key_from_samples(samples: &[f32], sample_rate: f64) -> Key {
    find_key(samples, sample_rate).unwrap_or((0, false))
}

/// Finds the musical key (pitch class, minor) with the Krumhansl-Schmuckler algorithm.
/// `None` when the signal is too short or silent.
pub fn find_key(samples: &[f32], sample_rate: f64) -> Option<Key> {
    let samples = after_intro(samples, sample_rate);
    let num_frames = samples.len().saturating_sub(KEY_FRAME_SIZE) / KEY_HOP_SIZE;

    // Hann window, for every other sample: the analysis decimates by 2.
    let window: Vec<f64> = (0..KEY_FRAME_SIZE)
        .step_by(2)
        .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f64 / (KEY_FRAME_SIZE - 1) as f64).cos()))
        .collect();
    let computed;
    let probes = if sample_rate == f64::from(ANALYSIS_SAMPLE_RATE) {
        &*ANALYSIS_KEY_PROBES
    } else {
        computed = key_probe_tables(sample_rate);
        &computed
    };

    // Accumulate magnitudes per frame, which avoids destructive phase interference.
    let mut chroma = [0.0f64; 12];
    let mut windowed = vec![0.0f64; window.len()];
    let frames = samples.windows(KEY_FRAME_SIZE).step_by(KEY_HOP_SIZE);
    for frame in frames.take(num_frames) {
        // Windowed once for all notes.
        for ((slot, &sample), w) in windowed
            .iter_mut()
            .zip(frame.iter().step_by(2))
            .zip(&window)
        {
            *slot = sample as f64 * w;
        }
        for (slot, note_probes) in chroma.iter_mut().zip(probes) {
            let magnitude = |probe: &KeyProbe| {
                let re = dot(&windowed, &probe.cos);
                let im = dot(&windowed, &probe.sin);
                (re * re + im * im).sqrt()
            };
            *slot += note_probes.iter().map(magnitude).sum::<f64>();
        }
    }

    let norm: f64 = chroma.iter().map(|&x| x * x).sum::<f64>().sqrt();
    if norm <= 1e-6 {
        return None;
    }
    let chroma = chroma.map(|x| x / norm);

    // Pearson correlation with the major and minor profiles in all 12 rotations
    let scores = (0..12).flat_map(|root| {
        let rotated = std::array::from_fn(|i| chroma[(i + root) % 12]);
        [&KRUMHANSL_MAJOR, &KRUMHANSL_MINOR].map(|profile| pearson_correlation(&rotated, profile))
    });
    let (best, _) = first_max(scores);
    Some((best / 2, best % 2 == 1))
}

/// Dot product, summed in independent lanes so the compiler can use SIMD.
fn dot(a: &[f64], b: &[f64]) -> f64 {
    const LANES: usize = 8;
    let (a_lanes, a_rest) = a.as_chunks::<LANES>();
    let (b_lanes, b_rest) = b.as_chunks::<LANES>();
    let mut sums = [0.0f64; LANES];
    for (x, y) in a_lanes.iter().zip(b_lanes) {
        for ((sum, x), y) in sums.iter_mut().zip(x).zip(y) {
            *sum += x * y;
        }
    }
    let rest: f64 = a_rest.iter().zip(b_rest).map(|(x, y)| x * y).sum();
    sums.iter().sum::<f64>() + rest
}

/// `cos(ω·i)` / `sin(ω·i)` for the even sample indices of one frame, for one probe frequency.
struct KeyProbe {
    cos: Vec<f64>,
    sin: Vec<f64>,
}

/// The probe tables of every pitch class (C .. B): one entry per octave 2..=5 whose frequency
/// lies in 100–1350 Hz, which leaves out the kick below.
fn key_probe_tables(sample_rate: f64) -> [Vec<KeyProbe>; 12] {
    std::array::from_fn(|p| {
        (2..=5)
            .filter_map(|octave| {
                let f = 440.0 * 2.0f64.powf(((p as i32 - 9) as f64) / 12.0 + (octave as f64 - 4.0));
                if !(100.0..=1350.0).contains(&f) {
                    return None;
                }
                let omega = 2.0 * PI * f / sample_rate;
                let (sin, cos) = (0..KEY_FRAME_SIZE)
                    .step_by(2)
                    .map(|i| {
                        let angle = omega * (i as f64);
                        (angle.sin(), angle.cos())
                    })
                    .unzip();
                Some(KeyProbe { cos, sin })
            })
            .collect()
    })
}

fn pearson_correlation(x: &[f64; 12], y: &[f64; 12]) -> f64 {
    let mean = |values: &[f64; 12]| values.iter().sum::<f64>() / 12.0;
    let (mean_x, mean_y) = (mean(x), mean(y));

    let (mut num, mut den_x, mut den_y) = (0.0, 0.0, 0.0);
    for (x, y) in x.iter().zip(y) {
        let (dx, dy) = (x - mean_x, y - mean_y);
        num += dx * dy;
        den_x += dx * dx;
        den_y += dy * dy;
    }

    let den = (den_x * den_y).sqrt();
    if den > 1e-9 { num / den } else { 0.0 }
}

/// Reads a trustworthy tempo (40–280 BPM) from a local file's tags.
pub fn read_bpm_tag(uri_or_path: &str) -> Option<f64> {
    let tagged = read_tags(uri_or_path)?;
    tag_file::main_tag(&tagged).and_then(bpm_in_tag)
}

fn read_tags(uri_or_path: &str) -> Option<TaggedFile> {
    tag_file::open(&crate::uri::local_path(uri_or_path)).ok()
}

fn bpm_in_tag(tag: &Tag) -> Option<f64> {
    // MP3 and M4A files have a field for whole numbers only, which has a key of its own.
    let text = tag
        .get_string(ItemKey::Bpm)
        .or_else(|| tag.get_string(ItemKey::IntegerBpm))?;
    let bpm = text.trim().parse::<f64>().ok()?;
    (40.0..=280.0).contains(&bpm).then_some(bpm)
}

/// The tempo and key (pitch class, minor) written in a local file's tags.
fn read_key_bpm_tags(uri_or_path: &str) -> (Option<f64>, Option<Key>) {
    let tagged = read_tags(uri_or_path);
    let Some(tag) = tagged.as_ref().and_then(tag_file::main_tag) else {
        return (None, None);
    };
    let bpm = bpm_in_tag(tag).map(|bpm| (bpm * 10.0).round() / 10.0);
    let key = tag
        .get_string(ItemKey::InitialKey)
        .and_then(parse_musical_key);
    (bpm, key)
}

/// The spelling of a key in the library, e.g. `"A m"` or `"C Maj"`.
fn key_name((root, is_minor): Key) -> String {
    let mode = if is_minor { "m" } else { "Maj" };
    format!("{} {mode}", CHROMATIC_NOTES[root])
}

/// Main analysis entry point: inspects a file and returns a full BPM and key result.
pub fn analyze_track_key_bpm(uri_or_path: &str) -> Result<TrackKeyBpm, AnalysisError> {
    let (bpm, key, source) = match read_key_bpm_tags(uri_or_path) {
        (Some(bpm), Some(key)) => (bpm, key, "tag"),
        // Tags are missing or incomplete: measure the audio.
        (bpm, key) => {
            let samples = decode_snippet_for_analysis(uri_or_path, SNIPPET_SECS)?;
            let rate = f64::from(ANALYSIS_SAMPLE_RATE);
            (
                bpm.unwrap_or_else(|| detect_bpm_from_samples(&samples, rate)),
                key.unwrap_or_else(|| detect_key_from_samples(&samples, rate)),
                "acoustic",
            )
        }
    };
    let (base_key_index, is_minor) = key;
    Ok(TrackKeyBpm {
        bpm,
        key_name: key_name(key),
        camelot: camelot_code(key).to_string(),
        base_key_index,
        is_minor,
        source: source.to_string(),
    })
}

/// A tempo and key as far as they can really be told.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MeasuredKeyBpm {
    pub bpm: Option<f64>,
    pub key_name: Option<String>,
}

/// Like [`analyze_track_key_bpm`], for results nobody checks: it leaves out what it cannot find
/// instead of filling in a placeholder, and fails on a decode timeout (a decoder error part-way
/// still returns a result from the samples read).
pub fn measure_track_key_bpm(uri_or_path: &str) -> Result<MeasuredKeyBpm, AnalysisError> {
    let (mut bpm, mut key) = read_key_bpm_tags(uri_or_path);
    if bpm.is_none() || key.is_none() {
        let samples = decode_complete_for_analysis(uri_or_path, SNIPPET_SECS)?;
        let rate = f64::from(ANALYSIS_SAMPLE_RATE);
        bpm = bpm.or_else(|| find_bpm(&samples, rate));
        key = key.or_else(|| find_key(&samples, rate));
    }
    Ok(MeasuredKeyBpm {
        bpm,
        key_name: key.map(key_name),
    })
}
