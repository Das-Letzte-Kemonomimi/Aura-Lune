//! Domain models for music analysis (chords, note transcription, stem separation, AI models).

use serde::{Deserialize, Serialize};

/// Chord information for a given time interval.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChordSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub chord: String,             // np. "C", "Am", "G7", "Fmaj7", "N" (No chord)
    pub root_note: String,         // np. "C", "A", "G"
    pub quality: String,           // np. "maj", "min", "7", "maj7", "min7", "sus4", "dim", "aug"
    pub bass_note: Option<String>, // np. "G" w "C/G" (slash chords)
    pub confidence: f32,           // 0.0 .. 1.0
    pub beat: u32,                 // beat number in the bar (1, 2, 3, 4)
    pub bar: u32,                  // bar number (1, 2, 3...)
}

/// A single beat grid point.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BeatPoint {
    pub time_ms: u64,
    pub beat_number: u32,  // 1, 2, 3, 4...
    pub is_downbeat: bool, // true for the 1st beat of the bar
}

/// Harmonic data and the beat grid of a track.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackChordsData {
    pub track_id: i64,
    pub file_hash: String,
    pub bpm: f64,
    pub key: String,     // np. "C Maj", "A min"
    pub camelot: String, // np. "8B", "8A"
    pub beat_grid: Vec<BeatPoint>,
    pub chords: Vec<ChordSegment>,
    pub analyzer_version: String,
}

/// A single note detected by polyphonic note transcription.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DetectedNote {
    pub onset_ms: u64,
    pub duration_ms: u64,
    pub midi_pitch: u8,       // 0 .. 127 (60 = C4)
    pub pitch_name: String,   // np. "C4", "A#3", "F5"
    pub cents_offset: i8,     // deviation from equal temperament (-50 .. +50)
    pub velocity: u8,         // 1 .. 127
    pub stem: Option<String>, // np. "vocals", "bass", "piano", "guitar"
}

/// Note transcription of a track (for the piano roll and MIDI export).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackTranscriptionData {
    pub track_id: i64,
    pub file_hash: String,
    pub notes: Vec<DetectedNote>,
    pub bpm: f64,
    pub analyzer_version: String,
}

/// Spectral waveform profile for a track (amplitude envelope + 3-band FFT energy per bucket).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackWaveformData {
    pub track_id: Option<i64>,
    pub sample_count: usize,
    /// Normalised amplitude/energy envelope per bucket (`0.05..=1.0`).
    pub peaks: Vec<f32>,
    /// Normalised `[low, mid, high]` FFT band energies per bucket (`0.0..=1.0`).
    pub bands: Vec<[f32; 3]>,
    pub analyzer_version: String,
    /// The decode ended early, so the buckets at the end are empty. Such a waveform is shown but
    /// never saved.
    #[serde(skip)]
    pub partial: bool,
}

/// Metadata of a track's separated audio stems.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StemSeparationData {
    pub track_id: i64,
    pub file_hash: String,
    pub model_name: String,
    pub stems_dir: String,
    pub vocals_path: String,
    pub drums_path: String,
    pub bass_path: String,
    pub other_path: String,
    pub piano_path: Option<String>,
    pub guitar_path: Option<String>,
}

/// Machine learning model task type.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum AiTaskType {
    StemSeparation,
    ChordDetection,
    NoteTranscription,
    /// Turns audio into an embedding ("Sounds like this").
    SoundSimilarity,
    /// Turns a description into an embedding in the same space ("Describe a playlist").
    SoundDescription,
    /// Finds how the kanji in Japanese lyrics are read.
    LyricsReading,
}

impl AiTaskType {
    pub fn as_str(&self) -> &'static str {
        match self {
            AiTaskType::StemSeparation => "stem_separation",
            AiTaskType::ChordDetection => "chord_detection",
            AiTaskType::NoteTranscription => "note_transcription",
            AiTaskType::SoundSimilarity => "sound_similarity",
            AiTaskType::SoundDescription => "sound_description",
            AiTaskType::LyricsReading => "lyrics_reading",
        }
    }

    pub fn from_str_repr(s: &str) -> Option<Self> {
        match s {
            "stem_separation" => Some(AiTaskType::StemSeparation),
            "chord_detection" => Some(AiTaskType::ChordDetection),
            "note_transcription" => Some(AiTaskType::NoteTranscription),
            "sound_similarity" => Some(AiTaskType::SoundSimilarity),
            "sound_description" => Some(AiTaskType::SoundDescription),
            "lyrics_reading" => Some(AiTaskType::LyricsReading),
            _ => None,
        }
    }
}

/// Information about an AI model registered in the model manager.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AiModelInfo {
    pub id: String,   // unique identifier, e.g. "clap_sound"
    pub name: String, // readable name, e.g. "CLAP Music (Sounds Like This)"
    pub task_type: AiTaskType,
    pub file_path: String,
    pub file_size: u64,
    pub sha256: String,
    pub license: String, // np. "MIT", "Apache-2.0"
    /// `None` for a retired model, which can only be deleted.
    pub download_url: Option<String>,
    pub is_installed: bool,
    pub description: String,
    /// Other files the model cannot run without, downloaded together with it.
    #[serde(default)]
    pub companions: Vec<AiModelFile>,
}

/// A small file that belongs to a model, such as a tokenizer vocabulary.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AiModelFile {
    pub file_path: String,
    pub file_size: u64,
    pub download_url: String,
    /// Git blob id of the file: hosts publish no SHA-256 for small text files.
    pub git_blob_sha1: String,
}

/// Music analysis engine capabilities reported to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnalysisCapabilities {
    pub gpu_available: bool,
    pub acceleration_provider: String, // "CPU", "CUDA", "ROCm", "Vulkan", "None"
    pub models: Vec<AiModelInfo>,
}

/// Stem mixer state.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StemMixerState {
    pub enabled: bool,
    pub vocals_volume: f32, // 0.0 .. 1.5 (1.0 = 0 dB)
    pub drums_volume: f32,
    pub bass_volume: f32,
    pub other_volume: f32,
    pub piano_volume: f32,
    pub guitar_volume: f32,
    pub vocals_mute: bool,
    pub drums_mute: bool,
    pub bass_mute: bool,
    pub other_mute: bool,
    pub piano_mute: bool,
    pub guitar_mute: bool,
    pub solo_stem: Option<String>, // np. Some("vocals")
    pub karaoke_mode: bool,        // quick vocal mute (vocals_mute = true)
}

impl StemMixerState {
    /// Computes the effective gain (linear 0.0 .. 2.0) of a stem, taking mute,
    /// solo and the quick karaoke mode into account.
    pub fn get_effective_volume(&self, stem: &str) -> f64 {
        if !self.enabled {
            return 1.0;
        }

        if let Some(ref solo) = self.solo_stem
            && solo != stem
        {
            return 0.0;
        }

        match stem {
            "vocals" => {
                if self.karaoke_mode || self.vocals_mute {
                    0.0
                } else {
                    self.vocals_volume as f64
                }
            }
            "drums" => {
                if self.drums_mute {
                    0.0
                } else {
                    self.drums_volume as f64
                }
            }
            "bass" => {
                if self.bass_mute {
                    0.0
                } else {
                    self.bass_volume as f64
                }
            }
            "other" => {
                if self.other_mute {
                    0.0
                } else {
                    self.other_volume as f64
                }
            }
            "piano" => {
                if self.piano_mute {
                    0.0
                } else {
                    self.piano_volume as f64
                }
            }
            "guitar" => {
                if self.guitar_mute {
                    0.0
                } else {
                    self.guitar_volume as f64
                }
            }
            _ => 1.0,
        }
    }
}

impl Default for StemMixerState {
    fn default() -> Self {
        Self {
            enabled: false,
            vocals_volume: 1.0,
            drums_volume: 1.0,
            bass_volume: 1.0,
            other_volume: 1.0,
            piano_volume: 1.0,
            guitar_volume: 1.0,
            vocals_mute: false,
            drums_mute: false,
            bass_mute: false,
            other_mute: false,
            piano_mute: false,
            guitar_mute: false,
            solo_stem: None,
            karaoke_mode: false,
        }
    }
}
