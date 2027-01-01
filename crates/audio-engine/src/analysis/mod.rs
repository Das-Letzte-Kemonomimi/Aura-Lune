//! Automatic musical key and tempo (BPM) detection.
//!
//! Uses:
//! 1. The Krumhansl-Schmuckler key-finding algorithm on a chromagram profile (12 pitch classes)
//!    to detect the key (Major/Minor) and its Camelot code (e.g. 8A, 8B).
//! 2. Autocorrelation of the energy transient envelope (onset detection) to detect the BPM.
//! 3. Optional ID3/Vorbis tag metadata (BPM, TKEY/INITIALKEY) when available.

mod beat_grid;
mod chord_export;
mod chords;
mod chroma;
mod decode;
mod file_report;
mod key_bpm;
mod replaygain;
mod silence;
mod transcription;
mod vocals;
mod waveform;
mod waveform_silence;

pub use chord_export::*;
pub use chords::*;
pub use decode::*;
pub use file_report::*;
pub use key_bpm::*;
pub use replaygain::*;
pub use silence::*;
pub use transcription::*;
pub use vocals::*;
pub use waveform::*;
pub use waveform_silence::*;

use crate::model_manager::cached_file_sha256;
use domain::analysis::{
    BeatPoint, ChordSegment, DetectedNote, TrackChordsData, TrackTranscriptionData,
};
use serde::{Deserialize, Serialize};

pub const CHROMATIC_NOTES: [&str; 12] = [
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

// Camelot Wheel:
// Minor: 1A=G#m, 2A=D#m, 3A=A#m, 4A=Fm, 5A=Cm, 6A=Gm, 7A=Dm, 8A=Am, 9A=Em, 10A=Bm, 11A=F#m, 12A=C#m
pub const CAMELOT_MINOR: [&str; 12] = [
    "5A",  // C
    "12A", // C#
    "7A",  // D
    "2A",  // D#
    "9A",  // E
    "4A",  // F
    "11A", // F#
    "6A",  // G
    "1A",  // G#
    "8A",  // A
    "3A",  // A#
    "10A", // B
];

// Major: 1B=B, 2B=F#, 3B=Db, 4B=Ab, 5B=Eb, 6B=Bb, 7B=F, 8B=C, 9B=G, 10B=D, 11B=A, 12B=E
pub const CAMELOT_MAJOR: [&str; 12] = [
    "8B",  // C
    "3B",  // C# (Db)
    "10B", // D
    "5B",  // D# (Eb)
    "12B", // E
    "7B",  // F
    "2B",  // F#
    "9B",  // G
    "4B",  // G# (Ab)
    "11B", // A
    "6B",  // A# (Bb)
    "1B",  // B
];

// Krumhansl-Schmuckler profiles (weights for the major and minor scales)
const KRUMHANSL_MAJOR: [f64; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const KRUMHANSL_MINOR: [f64; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

/// Key and tempo detection result for a track.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackKeyBpm {
    pub bpm: f64,
    pub key_name: String,      // e.g. "A min", "C Maj"
    pub camelot: String,       // e.g. "8A", "8B"
    pub base_key_index: usize, // 0 = C, 1 = C#, ..., 9 = A, 11 = B
    pub is_minor: bool,
    pub source: String, // "tag" or "acoustic"
}

/// A musical key: pitch class (0 = C … 11 = B) and whether it is minor.
pub type Key = (usize, bool);

/// The Camelot code of a key, e.g. `"8A"`.
pub(crate) fn camelot_code((root, is_minor): Key) -> &'static str {
    if is_minor {
        CAMELOT_MINOR[root]
    } else {
        CAMELOT_MAJOR[root]
    }
}

/// Index and value of the largest value, the first one of several equal ones.
fn first_max(values: impl Iterator<Item = f64>) -> (usize, f64) {
    values
        .enumerate()
        .fold((0, f64::NEG_INFINITY), |best, (i, v)| {
            if v > best.1 { (i, v) } else { best }
        })
}

/// The SHA-256 stored with a result, or a stand-in when the track is not a readable file.
fn file_hash(uri_or_path: &str, track_id: i64) -> String {
    cached_file_sha256(&crate::uri::local_path(uri_or_path))
        .unwrap_or_else(|_| format!("hash_{track_id}"))
}

/// Parses a string holding a musical key (Camelot or letter notation).
pub fn parse_musical_key(raw: &str) -> Option<Key> {
    let s = raw.trim();
    let upper = s.to_uppercase();

    // The Camelot wheel (e.g. "8A", "08B", "11A")
    let code = upper.trim_start_matches('0');
    let on_wheel = |wheel: &[&str; 12]| wheel.iter().position(|c| *c == code);
    if let Some(index) = on_wheel(&CAMELOT_MINOR) {
        return Some((index, true));
    }
    if let Some(index) = on_wheel(&CAMELOT_MAJOR) {
        return Some((index, false));
    }

    // Standard notation (Am, C#m, C Maj, G#, F# minor, etc.)
    let is_minor = upper.contains("MIN") || (upper.contains('M') && !upper.contains("MAJ"));
    let note: String = upper
        .chars()
        .take_while(|c| c.is_alphabetic() || *c == '#')
        .collect();
    let root = match note.strip_suffix('M').unwrap_or(&note) {
        "C" => 0,
        "C#" | "DB" => 1,
        "D" => 2,
        "D#" | "EB" => 3,
        "E" => 4,
        "F" => 5,
        "F#" | "GB" => 6,
        "G" => 7,
        "G#" | "AB" => 8,
        "A" => 9,
        "A#" | "BB" => 10,
        "B" => 11,
        _ => return None,
    };
    Some((root, is_minor))
}
