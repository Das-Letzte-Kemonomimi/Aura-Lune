//! Chord recognition (chromagram → cosine emissions → Viterbi), bar segmentation,
//! transposition and export.
//!
//! Flow: `chroma.rs` (STFT, peaks, tuning) → median chromagram per beat →
//! cosine similarity to templates → softmax with temperature → Viterbi → segments
//! (each one inside a single bar).

use super::chroma::{StftChroma, normalize_chroma};
use super::*;
use crate::AnalysisError;
use std::sync::LazyLock;

pub use super::beat_grid::extract_beat_grid;

/// Chord algorithm version stored in the cache; entries from another version are ignored.
pub const CHORD_ANALYZER_VERSION: &str = "2.1.0-chroma-hmm";

/// Maximum length of analysed audio (seconds).
const CHORD_ANALYSIS_MAX_SECONDS: f64 = 900.0;

/// Probability of staying on the same chord on the next beat.
const SELF_TRANSITION_PROB: f64 = 0.4;
/// How much more likely a move by a fourth/fifth is than any other chord change.
const FOURTH_FIFTH_TRANSITION_BONUS: f64 = 2.0;
/// Softmax temperature of the emissions (lower = sharper evidence from the chromagram).
const EMISSION_TEMPERATURE: f64 = 0.1;
/// Similarity multiplier for seventh, sus, diminished and augmented chords.
const COMPLEX_CHORD_PRIOR: f64 = 0.92;
/// Weak probability boost for diatonic chords (≤ 1.1×).
const DIATONIC_PRIOR: f64 = 1.1;
/// Absolute RMS silence threshold.
const SILENCE_RMS_ABS: f64 = 1e-3;
/// A beat is silence when its RMS < this fraction of the track's median RMS.
const SILENCE_RMS_REL: f64 = 0.05;
/// Probability floor applied before taking the logarithm.
const MIN_PROB: f64 = 1e-12;

/// Chord definition used to build the chroma templates.
#[derive(Debug, Clone)]
pub struct ChordDef {
    pub root_idx: usize,
    pub quality: &'static str,
    pub symbol: String,
    pub template: [f64; 12],
    /// Cosine similarity multiplier (< 1 for extended chords, so triads win).
    pub prior: f64,
}

/// The templates every analysis uses.
static CHORD_TEMPLATES: LazyLock<Vec<ChordDef>> = LazyLock::new(generate_chord_templates);
/// [`log_transitions_to`] of [`CHORD_TEMPLATES`].
static LOG_TRANSITIONS: LazyLock<Vec<f64>> = LazyLock::new(|| log_transitions_to(&CHORD_TEMPLATES));

/// Builds the full set of chroma templates for 12 roots and 9 chord types (+ the silence / no-chord state).
pub fn generate_chord_templates() -> Vec<ChordDef> {
    // Quality, symbol suffix, intervals above the root and their weights.
    type Quality = (&'static str, &'static str, &'static [usize], &'static [f64]);
    const QUALITIES: [Quality; 9] = [
        ("maj", "", &[0, 4, 7], &[1.0, 0.8, 0.8]),
        ("min", "m", &[0, 3, 7], &[1.0, 0.8, 0.8]),
        ("7", "7", &[0, 4, 7, 10], &[1.0, 0.7, 0.7, 0.6]),
        ("maj7", "maj7", &[0, 4, 7, 11], &[1.0, 0.7, 0.7, 0.6]),
        ("min7", "m7", &[0, 3, 7, 10], &[1.0, 0.7, 0.7, 0.6]),
        ("sus4", "sus4", &[0, 5, 7], &[1.0, 0.8, 0.7]),
        ("sus2", "sus2", &[0, 2, 7], &[1.0, 0.7, 0.7]),
        ("dim", "dim", &[0, 3, 6], &[1.0, 0.8, 0.8]),
        ("aug", "aug", &[0, 4, 8], &[1.0, 0.8, 0.8]),
    ];

    let mut defs = Vec::with_capacity(12 * QUALITIES.len() + 1);
    for (root_idx, root_name) in CHROMATIC_NOTES.iter().enumerate() {
        for (quality, suffix, intervals, weights) in QUALITIES {
            let mut template = [0.0; 12];
            for (interval, &weight) in intervals.iter().zip(weights) {
                template[(root_idx + interval) % 12] = weight;
            }
            normalize_chroma(&mut template);
            defs.push(ChordDef {
                root_idx,
                quality,
                symbol: format!("{root_name}{suffix}"),
                template,
                prior: if matches!(quality, "maj" | "min") {
                    1.0
                } else {
                    COMPLEX_CHORD_PRIOR
                },
            });
        }
    }
    // The no-chord / silence state comes last.
    defs.push(ChordDef {
        root_idx: 0,
        quality: "N",
        symbol: "N".to_string(),
        template: [0.0; 12],
        prior: 1.0,
    });
    defs
}

/// Derives a chord's root and quality from its symbol (e.g. `"Dm7"`, `"C#maj7/G"`); unknown
/// suffixes give the quality `"maj"`. Returns `("N", "N")` for no chord.
pub fn parse_chord_symbol(symbol: &str) -> (String, &'static str) {
    let main = symbol.trim().split('/').next().unwrap_or("");
    if main.is_empty() || main == "N" {
        return ("N".to_string(), "N");
    }
    let mut chars = main.chars();
    let mut root: String = chars
        .next()
        .map(|c| c.to_ascii_uppercase())
        .into_iter()
        .collect();
    let rest = chars.as_str();
    let suffix = rest.strip_prefix(['#', 'b']).unwrap_or(rest);
    root.push_str(&rest[..rest.len() - suffix.len()]);

    let quality = match suffix {
        "" | "M" => "maj",
        "m" | "min" | "-" => "min",
        "7" => "7",
        "maj7" | "M7" => "maj7",
        "m7" | "min7" | "-7" => "min7",
        "sus4" | "sus" => "sus4",
        "sus2" => "sus2",
        "dim" | "o" => "dim",
        "aug" | "+" => "aug",
        s if s.starts_with("maj") => "maj7",
        s if s.starts_with("min") || (s.starts_with('m') && !s.starts_with("ma")) => {
            if s.contains('7') { "min7" } else { "min" }
        }
        s if s.contains('7') => "7",
        _ => "maj",
    };
    (root, quality)
}

/// Emissions of one beat: `(probabilities, similarities)` for each state.
///
/// Similarity is the cosine of chromagram and template times the chord's `prior`. Probabilities are
/// the softmax of the similarities with temperature [`EMISSION_TEMPERATURE`], so the evidence scale
/// matches the transition probability scale. For silence the "N" state wins.
fn chord_emissions(chroma: &[f64; 12], silent: bool, defs: &[ChordDef]) -> (Vec<f64>, Vec<f64>) {
    let no_chord = defs.len() - 1;
    let mut sims = vec![0.0f64; defs.len()];
    if silent {
        sims[no_chord] = 1.0;
    } else {
        for (sim, def) in sims.iter_mut().zip(&defs[..no_chord]) {
            let dot: f64 = chroma.iter().zip(&def.template).map(|(c, t)| c * t).sum();
            *sim = (dot * def.prior).clamp(0.0, 1.0);
        }
    }
    let max = sims.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let mut probs: Vec<f64> = sims
        .iter()
        .map(|s| ((s - max) / EMISSION_TEMPERATURE).exp())
        .collect();
    let total: f64 = probs.iter().sum();
    for p in &mut probs {
        *p /= total;
    }
    (probs, sims)
}

/// Matrix of transition log-probabilities, one row per *next* state: Viterbi compares all previous
/// states for one next state, so they lie next to each other.
/// The probabilities of leaving a state are normalised; staying = [`SELF_TRANSITION_PROB`], the rest is spread evenly
/// with a [`FOURTH_FIFTH_TRANSITION_BONUS`] for moves by a fourth/fifth.
fn log_transitions_to(defs: &[ChordDef]) -> Vec<f64> {
    let n = defs.len();
    let no_chord = n - 1;
    let mut log_trans = vec![0.0f64; n * n];
    for prev in 0..n {
        let weight = |next: usize| -> f64 {
            if next == prev {
                return 0.0;
            }
            let steps = (defs[next].root_idx + 12 - defs[prev].root_idx) % 12;
            if matches!(steps, 5 | 7) && prev != no_chord && next != no_chord {
                FOURTH_FIFTH_TRANSITION_BONUS
            } else {
                1.0
            }
        };
        let total: f64 = (0..n).map(weight).sum();
        for next in 0..n {
            let p = if next == prev {
                SELF_TRANSITION_PROB
            } else {
                (1.0 - SELF_TRANSITION_PROB) * weight(next) / total
            };
            log_trans[next * n + prev] = p.max(MIN_PROB).ln();
        }
    }
    log_trans
}

/// Smooths the chord sequence with the Viterbi algorithm (HMM).
///
/// `emission_probs[t][s]` come from [`chord_emissions`] and `log_trans` from
/// [`log_transitions_to`]. The key only adds a weak diatonic prior ([`DIATONIC_PRIOR`]).
fn viterbi(
    emission_probs: &[Vec<f64>],
    chord_defs: &[ChordDef],
    log_trans: &[f64],
    key: Option<Key>,
) -> Vec<usize> {
    let n = chord_defs.len();
    let is_diatonic = |def: &ChordDef| {
        key.is_some_and(|(root, is_minor)| {
            let scale = if is_minor {
                [0, 2, 3, 5, 7, 8, 10]
            } else {
                [0, 2, 4, 5, 7, 9, 11]
            };
            def.quality != "N" && scale.contains(&((def.root_idx + 12 - root) % 12))
        })
    };
    let diatonic_log: Vec<f64> = chord_defs
        .iter()
        .map(|def| {
            if is_diatonic(def) {
                DIATONIC_PRIOR.ln()
            } else {
                0.0
            }
        })
        .collect();
    let log_emit = |t: usize, s: usize| emission_probs[t][s].max(MIN_PROB).ln() + diatonic_log[s];

    let mut score: Vec<f64> = (0..n).map(|s| log_emit(0, s)).collect();
    let mut next_score = vec![0.0f64; n];
    let mut backpointer = vec![0u16; emission_probs.len() * n];
    for t in 1..emission_probs.len() {
        for s in 0..n {
            let to_state = &log_trans[s * n..(s + 1) * n];
            let (best_prev, best) = first_max(score.iter().zip(to_state).map(|(a, b)| a + b));
            next_score[s] = best + log_emit(t, s);
            backpointer[t * n + s] = best_prev as u16;
        }
        std::mem::swap(&mut score, &mut next_score);
    }

    let mut path = vec![first_max(score.into_iter()).0; emission_probs.len()];
    for t in (1..path.len()).rev() {
        path[t - 1] = backpointer[t * n + path[t]] as usize;
    }
    path
}

/// A single beat between two identical chords is noise, so it is absorbed.
fn absorb_single_beat_flickers(path: &mut [usize]) {
    for i in 1..path.len().saturating_sub(1) {
        if path[i] != path[i - 1] && path[i - 1] == path[i + 1] {
            path[i] = path[i - 1];
        }
    }
}

/// Runs the full harmonic analysis of audio samples (bar grid + chords + Viterbi).
pub fn detect_chords_from_samples(
    samples: &[f32],
    sample_rate: f64,
    bpm: f64,
    key: Option<Key>,
) -> (Vec<BeatPoint>, Vec<ChordSegment>) {
    let beat_grid = extract_beat_grid(samples, sample_rate, bpm);
    let chords = detect_chords_with_grid(samples, sample_rate, &beat_grid, key);
    (beat_grid, chords)
}

/// Recognises chords on a given beat grid. Every returned segment fits in one bar
/// and carries its real bar number; the last segment reaches the end of the analysed audio.
/// Beats before the first downbeat (the pickup) are skipped.
pub fn detect_chords_with_grid(
    samples: &[f32],
    sample_rate: f64,
    beat_grid: &[BeatPoint],
    key: Option<Key>,
) -> Vec<ChordSegment> {
    let first = beat_grid.iter().position(|b| b.is_downbeat).unwrap_or(0);
    let beats = &beat_grid[first..];
    if beats.is_empty() || sample_rate <= 0.0 {
        return Vec::new();
    }
    let stft = StftChroma::compute(samples, sample_rate);
    if stft.chroma.is_empty() {
        return Vec::new();
    }
    let audio_end_ms = (samples.len() as f64 / sample_rate * 1000.0).round() as u64;

    let chord_defs = &*CHORD_TEMPLATES;
    let mut rms_sorted = stft.rms.clone();
    rms_sorted.sort_by(f64::total_cmp);
    let median_rms = rms_sorted[rms_sorted.len() / 2];
    let silence_rms = SILENCE_RMS_ABS.max(SILENCE_RMS_REL * median_rms);

    let mut emissions = Vec::with_capacity(beats.len());
    let mut similarities = Vec::with_capacity(beats.len());
    let mut column = Vec::new();
    for (i, beat) in beats.iter().enumerate() {
        let end_ms = beats.get(i + 1).map_or(audio_end_ms, |b| b.time_ms);
        let (chroma, rms) = stft.beat_chroma(beat.time_ms as f64, end_ms as f64, &mut column);
        let silent = rms < silence_rms || chroma.iter().all(|&c| c == 0.0);
        let (probs, sims) = chord_emissions(&chroma, silent, chord_defs);
        emissions.push(probs);
        similarities.push(sims);
    }

    let mut path = viterbi(&emissions, chord_defs, &LOG_TRANSITIONS, key);
    absorb_single_beat_flickers(&mut path);

    segments_per_bar(beats, &path, &similarities, chord_defs, audio_end_ms)
}

/// Turns a chord path (one state per beat) into segments that never cross a bar line.
fn segments_per_bar(
    beats: &[BeatPoint],
    path: &[usize],
    similarities: &[Vec<f64>],
    chord_defs: &[ChordDef],
    audio_end_ms: u64,
) -> Vec<ChordSegment> {
    // A segment starts at every bar line and at every change of the chord.
    let starts: Vec<usize> = (0..beats.len())
        .filter(|&i| i == 0 || beats[i].is_downbeat || path[i] != path[i - 1])
        .collect();
    let mut bar = 0u32;
    starts
        .iter()
        .enumerate()
        .map(|(n, &start)| {
            let end = starts.get(n + 1).copied().unwrap_or(beats.len());
            let first = &beats[start];
            bar += u32::from(first.is_downbeat);
            let def = &chord_defs[path[start]];
            let confidence = (start..end).map(|i| similarities[i][path[i]]).sum::<f64>();
            ChordSegment {
                start_ms: first.time_ms,
                end_ms: beats
                    .get(end)
                    .map_or(audio_end_ms.max(first.time_ms + 1), |b| b.time_ms),
                chord: def.symbol.clone(),
                root_note: CHROMATIC_NOTES[def.root_idx].to_string(),
                quality: def.quality.to_string(),
                bass_note: None,
                confidence: (confidence / (end - start) as f64) as f32,
                beat: first.beat_number,
                bar: bar.max(1),
            }
        })
        .collect()
}

/// Entry point of the harmonic analysis for a file path or URI.
///
/// Analyses the whole track (up to [`CHORD_ANALYSIS_MAX_SECONDS`]). A decode timeout
/// is an error, so an incomplete result never reaches the cache.
/// A trustworthy tempo from the file's tags takes precedence over acoustic detection.
pub fn analyze_track_chords_and_grid(
    uri_or_path: &str,
    track_id: i64,
) -> Result<TrackChordsData, AnalysisError> {
    let samples = decode_complete_for_analysis(uri_or_path, CHORD_ANALYSIS_MAX_SECONDS)?;
    let sample_rate = f64::from(ANALYSIS_SAMPLE_RATE);

    let bpm =
        read_bpm_tag(uri_or_path).unwrap_or_else(|| detect_bpm_from_samples(&samples, sample_rate));
    let key = detect_key_from_samples(&samples, sample_rate);
    let (key_idx, is_minor) = key;
    let mode = if is_minor { "min" } else { "Maj" };
    let (beat_grid, chords) = detect_chords_from_samples(&samples, sample_rate, bpm, Some(key));

    Ok(TrackChordsData {
        track_id,
        file_hash: file_hash(uri_or_path, track_id),
        bpm,
        key: format!("{} {mode}", CHROMATIC_NOTES[key_idx]),
        camelot: camelot_code(key).to_string(),
        beat_grid,
        chords,
        analyzer_version: CHORD_ANALYZER_VERSION.to_string(),
    })
}
