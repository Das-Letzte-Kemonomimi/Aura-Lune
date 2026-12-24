//! Tempo detection (onset-envelope autocorrelation) and key detection (Krumhansl-Schmuckler).

use super::*;
use crate::AnalysisError;
use lofty::file::TaggedFileExt;
use std::f64::consts::PI;
use std::path::Path;
use std::sync::LazyLock;

/// How much of a track is decoded to find its tempo and key.
const SNIPPET_SECS: f64 = 70.0;
/// Shown when a track has no tempo that can be measured.
const FALLBACK_BPM: f64 = 128.0;

/// Like [`find_bpm`], with a placeholder when there is no tempo to find.
pub fn detect_bpm_from_samples(samples: &[f32], sample_rate: f64) -> f64 {
    find_bpm(samples, sample_rate).unwrap_or(FALLBACK_BPM)
}

/// Finds the BPM from the autocorrelation of the energy onset envelope of an audio signal.
/// `None` when it is too short or has no onsets.
pub fn find_bpm(samples: &[f32], sample_rate: f64) -> Option<f64> {
    if samples.len() < 2048 {
        return None;
    }

    // Skip the intro (the first 20 s if there are >= 45 s of samples, otherwise 15%)
    let skip_samples = if samples.len() >= (45.0 * sample_rate) as usize {
        (20.0 * sample_rate) as usize
    } else {
        (samples.len() as f64 * 0.15) as usize
    };
    let max_analysis_samples = (45.0 * sample_rate) as usize;
    let end_samples = (skip_samples + max_analysis_samples).min(samples.len());
    let analysis_samples = &samples[skip_samples..end_samples];

    let hop_size = 512usize;
    let hops_per_sec = sample_rate / (hop_size as f64);
    let num_hops = analysis_samples.len() / hop_size;

    if num_hops < 30 {
        return None;
    }

    // 1. RMS energy envelope for every hop window
    let mut energy = Vec::with_capacity(num_hops);
    for h in 0..num_hops {
        let chunk = &analysis_samples[h * hop_size..(h + 1) * hop_size];
        let sum_sq: f64 = chunk.iter().map(|&s| (s as f64) * (s as f64)).sum();
        energy.push((sum_sq / hop_size as f64).sqrt());
    }

    // 2. Onsets (positive energy difference)
    let mut onset = Vec::with_capacity(num_hops);
    onset.push(0.0);
    for h in 1..num_hops {
        let diff = energy[h] - energy[h - 1];
        onset.push(if diff > 0.0 { diff } else { 0.0 });
    }

    // Remove the DC component (local moving average)
    let win = 15;
    let mut onset_filtered = Vec::with_capacity(num_hops);
    for i in 0..num_hops {
        let start = i.saturating_sub(win);
        let end = (i + win + 1).min(num_hops);
        let avg: f64 = onset[start..end].iter().sum::<f64>() / (end - start) as f64;
        let val = (onset[i] - avg).max(0.0);
        onset_filtered.push(val);
    }

    // 3. Autocorrelation over the 65–185 BPM range
    let min_bpm = 65.0;
    let max_bpm = 185.0;
    let lag_min = ((60.0 / max_bpm) * hops_per_sec).round() as usize;
    let lag_max = ((60.0 / min_bpm) * hops_per_sec).round() as usize;

    let mut best_lag = lag_min;
    let mut best_corr = -1.0;

    let mut corr_values = vec![0.0; lag_max + 2];

    for lag in lag_min..=lag_max {
        if lag >= num_hops {
            break;
        }
        let mut sum = 0.0;
        for i in 0..(num_hops - lag) {
            sum += onset_filtered[i] * onset_filtered[i + lag];
        }
        corr_values[lag] = sum;
        if sum > best_corr {
            best_corr = sum;
            best_lag = lag;
        }
    }

    if best_corr <= 0.0 || best_lag <= 1 {
        return None;
    }

    // 4. Parabolic interpolation around the peak
    let y1 = corr_values[best_lag - 1];
    let y2 = corr_values[best_lag];
    let y3 = corr_values[best_lag + 1];

    let denom = 2.0 * (y1 - 2.0 * y2 + y3);
    let delta = if denom.abs() > 1e-6 {
        (y1 - y3) / denom
    } else {
        0.0
    };

    let fine_lag = (best_lag as f64 + delta).max(1.0);
    let mut bpm = (60.0 * hops_per_sec) / fine_lag;

    // Check the doubled tempo (harmonic at half the lag, half_lag)
    let half_lag = best_lag / 2;
    if half_lag >= lag_min && corr_values[half_lag] >= 0.70 * corr_values[best_lag] {
        let y1_h = corr_values[half_lag - 1];
        let y2_h = corr_values[half_lag];
        let y3_h = corr_values[half_lag + 1];
        let denom_h = 2.0 * (y1_h - 2.0 * y2_h + y3_h);
        let delta_h = if denom_h.abs() > 1e-6 {
            (y1_h - y3_h) / denom_h
        } else {
            0.0
        };
        let fine_half_lag = (half_lag as f64 + delta_h).max(1.0);
        bpm = (60.0 * hops_per_sec) / fine_half_lag;
    } else if bpm < 85.0 {
        bpm *= 2.0;
    }

    // Octave correction: the standard track tempo range [75 .. 185]
    while bpm < 75.0 {
        bpm *= 2.0;
    }
    while bpm > 185.0 {
        bpm /= 2.0;
    }

    Some((bpm * 10.0).round() / 10.0)
}

/// STFT window of the key detection.
const KEY_FRAME_SIZE: usize = 4096;

/// The probe tables (about 1.4 MB) for the rate every track is analysed at.
static ANALYSIS_KEY_PROBES: LazyLock<[Vec<KeyProbe>; 12]> =
    LazyLock::new(|| key_probe_tables(f64::from(ANALYSIS_SAMPLE_RATE), KEY_FRAME_SIZE));

/// Like [`find_key`], with C major when there is no key to find.
pub fn detect_key_from_samples(samples: &[f32], sample_rate: f64) -> (usize, bool) {
    find_key(samples, sample_rate).unwrap_or((0, false))
}

/// Finds the musical key (pitch class, minor) with the Krumhansl-Schmuckler algorithm.
/// `None` when the signal is too short or silent.
pub fn find_key(samples: &[f32], sample_rate: f64) -> Option<(usize, bool)> {
    if samples.is_empty() {
        return None;
    }

    let mut chroma = [0.0f64; 12];

    // STFT window: 4096 samples (~185 ms), hop: 2048 samples (50% overlap)
    let frame_size = KEY_FRAME_SIZE;
    let hop_size = 2048usize;

    // Skip the intro (the first 20 s if the file is >= 45 s long, otherwise the first 15%)
    let skip_samples = if samples.len() >= (45.0 * sample_rate) as usize {
        (20.0 * sample_rate) as usize
    } else {
        (samples.len() as f64 * 0.15) as usize
    };
    let max_analysis_samples = (45.0 * sample_rate) as usize;
    let end_samples = (skip_samples + max_analysis_samples).min(samples.len());
    let analysis_samples = &samples[skip_samples..end_samples];

    let num_frames = analysis_samples.len().saturating_sub(frame_size) / hop_size;
    if num_frames == 0 {
        return None;
    }

    // Hann window
    let hanning: Vec<f64> = (0..frame_size)
        .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f64 / (frame_size - 1) as f64).cos()))
        .collect();

    // Analyse octaves 2 to 5 (100 Hz to 1350 Hz) to avoid sub-bass (kick) interference < 100 Hz.
    // The probe frequencies and their cos/sin tables do not depend on the frame.
    let cached = (sample_rate == f64::from(ANALYSIS_SAMPLE_RATE)).then(|| &*ANALYSIS_KEY_PROBES);
    let computed;
    let probes = match cached {
        Some(probes) => probes,
        None => {
            computed = key_probe_tables(sample_rate, KEY_FRAME_SIZE);
            &computed
        }
    };
    let mut windowed = vec![0.0f64; frame_size.div_ceil(2)];

    // Accumulate magnitudes per frame, which avoids destructive phase interference.
    for f_idx in 0..num_frames {
        let frame_start = f_idx * hop_size;
        let frame = &analysis_samples[frame_start..frame_start + frame_size];
        // Every other sample (the analysis decimates by 2), windowed once for all notes.
        for (slot, i) in windowed.iter_mut().zip((0..frame_size).step_by(2)) {
            *slot = frame[i] as f64 * hanning[i];
        }

        for (chroma_slot, note_probes) in chroma.iter_mut().zip(probes) {
            let mut note_frame_energy = 0.0;
            for probe in note_probes {
                let re = dot(&windowed, &probe.cos);
                let im = dot(&windowed, &probe.sin);
                note_frame_energy += (re * re + im * im).sqrt();
            }
            *chroma_slot += note_frame_energy;
        }
    }

    // Normalise the chroma vector
    let chroma_norm: f64 = chroma.iter().map(|&x| x * x).sum::<f64>().sqrt();
    if chroma_norm <= 1e-6 {
        return None;
    }
    for val in chroma.iter_mut() {
        *val /= chroma_norm;
    }

    // Pearson correlation with the major/minor profiles for all 12 rotations
    let mut best_score = -2.0;
    let mut best_key = 0;
    let mut best_is_minor = false;

    for r in 0..12 {
        let mut rotated_chroma = [0.0; 12];
        for i in 0..12 {
            rotated_chroma[i] = chroma[(i + r) % 12];
        }

        let score_major = pearson_correlation(&rotated_chroma, &KRUMHANSL_MAJOR);
        let score_minor = pearson_correlation(&rotated_chroma, &KRUMHANSL_MINOR);

        if score_major > best_score {
            best_score = score_major;
            best_key = r;
            best_is_minor = false;
        }
        if score_minor > best_score {
            best_score = score_minor;
            best_key = r;
            best_is_minor = true;
        }
    }

    Some((best_key, best_is_minor))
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
/// lies in 100–1350 Hz.
fn key_probe_tables(sample_rate: f64, frame_size: usize) -> [Vec<KeyProbe>; 12] {
    std::array::from_fn(|p| {
        (2..=5)
            .filter_map(|octave| {
                let f = 440.0 * 2.0f64.powf(((p as i32 - 9) as f64) / 12.0 + (octave as f64 - 4.0));
                if !(100.0..=1350.0).contains(&f) {
                    return None;
                }
                let omega = 2.0 * PI * f / sample_rate;
                let (sin, cos) = (0..frame_size)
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
    let mean_x = x.iter().sum::<f64>() / 12.0;
    let mean_y = y.iter().sum::<f64>() / 12.0;

    let mut num = 0.0;
    let mut den_x = 0.0;
    let mut den_y = 0.0;

    for i in 0..12 {
        let dx = x[i] - mean_x;
        let dy = y[i] - mean_y;
        num += dx * dy;
        den_x += dx * dx;
        den_y += dy * dy;
    }

    let den = (den_x * den_y).sqrt();
    if den > 1e-9 { num / den } else { 0.0 }
}

/// Reads a trustworthy tempo (40–280 BPM) from a local file's tags.
pub fn read_bpm_tag(uri_or_path: &str) -> Option<f64> {
    let local = crate::uri::local_path(uri_or_path);
    let tagged = lofty::probe::Probe::open(local.as_path())
        .ok()?
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let bpm: f64 = tag
        .get_string(lofty::tag::ItemKey::Bpm)?
        .trim()
        .parse()
        .ok()?;
    (40.0..=280.0).contains(&bpm).then_some(bpm)
}

/// The tempo and key (pitch class, minor) written in a local file's tags.
fn read_key_bpm_tags(file_path: &Path) -> (Option<f64>, Option<(usize, bool)>) {
    let Ok(tagged_file) = lofty::probe::Probe::open(file_path).and_then(|probe| probe.read())
    else {
        return (None, None);
    };
    let Some(tag) = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())
    else {
        return (None, None);
    };
    let bpm = tag
        .get_string(lofty::tag::ItemKey::Bpm)
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|bpm| (40.0..=280.0).contains(bpm))
        .map(|bpm| (bpm * 10.0).round() / 10.0);
    let key = tag
        .get_string(lofty::tag::ItemKey::InitialKey)
        .and_then(parse_musical_key);
    (bpm, key)
}

/// The spelling of a key in the library, e.g. `"A m"` or `"C Maj"`.
fn key_name(base_key_index: usize, is_minor: bool) -> String {
    let mode = if is_minor { "m" } else { "Maj" };
    format!("{} {mode}", CHROMATIC_NOTES[base_key_index])
}

/// Main analysis entry point: inspects a file and returns a full BPM and key result.
pub fn analyze_track_key_bpm(uri_or_path: &str) -> Result<TrackKeyBpm, AnalysisError> {
    let (tag_bpm, tag_key) = read_key_bpm_tags(&crate::uri::local_path(uri_or_path));
    let (bpm, (base_key_index, is_minor), source) = match (tag_bpm, tag_key) {
        (Some(bpm), Some(key)) => (bpm, key, "tag"),
        // Tags are missing or incomplete: measure the audio.
        _ => {
            let samples = decode_snippet_for_analysis(uri_or_path, SNIPPET_SECS)?;
            let rate = f64::from(ANALYSIS_SAMPLE_RATE);
            (
                tag_bpm.unwrap_or_else(|| detect_bpm_from_samples(&samples, rate)),
                tag_key.unwrap_or_else(|| detect_key_from_samples(&samples, rate)),
                "acoustic",
            )
        }
    };
    let wheel = if is_minor {
        &CAMELOT_MINOR
    } else {
        &CAMELOT_MAJOR
    };
    Ok(TrackKeyBpm {
        bpm,
        key_name: key_name(base_key_index, is_minor),
        camelot: wheel[base_key_index].to_string(),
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
    let (mut bpm, mut key) = read_key_bpm_tags(&crate::uri::local_path(uri_or_path));
    if bpm.is_none() || key.is_none() {
        let samples = decode_complete_for_analysis(uri_or_path, SNIPPET_SECS)?;
        let rate = f64::from(ANALYSIS_SAMPLE_RATE);
        bpm = bpm.or_else(|| find_bpm(&samples, rate));
        key = key.or_else(|| find_key(&samples, rate));
    }
    Ok(MeasuredKeyBpm {
        bpm,
        key_name: key.map(|(index, is_minor)| key_name(index, is_minor)),
    })
}
