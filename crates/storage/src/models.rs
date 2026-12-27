//! Data models, SQLite records and the library and player DTOs.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("SQLite database error: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("Migration error: {0}")]
    Migration(String),
    /// A calculation on a worker thread did not finish.
    #[error("Background task failed: {0}")]
    Task(String),
    #[error("Data serialisation error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error(transparent)]
    Domain(#[from] domain::DomainError),
}

/// Version of the tag fields the scanner extracts. Bump it when the scanner starts reading a new
/// tag (e.g. genre): rows with an older `tag_version` are re-read on the next scan even when the
/// file is unchanged.
///
/// 2: every genre field is kept, not only the first.
/// 3: per-track release year is stored in `tracks.year`.
/// 4: composers are stored in `tracks.composer`.
/// 5: the embedded picture is told apart by `tracks.cover_hash`.
pub const CURRENT_TAG_VERSION: i64 = 5;

/// A track record in the database.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, PartialEq)]
pub struct TrackRecord {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album_artist: Option<String>,
    pub album_id: Option<i64>,
    pub disc_no: Option<i64>,
    pub track_no: Option<i64>,
    pub duration_ms: i64,
    pub format: String,
    pub sample_rate: i64,
    pub channels: i64,
    pub bit_depth: Option<i64>,
    pub file_size: i64,
    pub modified_time: i64,
    #[sqlx(default)]
    pub is_favorite: Option<bool>,
    #[sqlx(default)]
    pub play_count: Option<i64>,
    #[sqlx(default)]
    pub last_played_at: Option<i64>,
    #[sqlx(default)]
    pub total_play_time_ms: Option<i64>,
    #[sqlx(default)]
    pub bpm: Option<f64>,
    #[sqlx(default)]
    pub initial_key: Option<String>,
    #[sqlx(default)]
    pub replaygain_track_gain: Option<f64>,
    #[sqlx(default)]
    pub replaygain_track_peak: Option<f64>,
    #[sqlx(default)]
    pub rating: Option<i64>,
    /// Unix seconds when the track first entered the library (kept across rescans).
    #[sqlx(default)]
    #[serde(default)]
    pub added_at: Option<i64>,
    /// Primary genre tag, filled by the scanner (`None` until the track is re-read).
    #[sqlx(default)]
    #[serde(default)]
    pub genre: Option<String>,
    /// Tag-reader version that produced this row (see [`CURRENT_TAG_VERSION`]).
    #[sqlx(default)]
    #[serde(default)]
    pub tag_version: Option<i64>,
    /// Raw `ALBUMARTIST` tag, `None` when the file has none (album grouping decides then).
    #[sqlx(default)]
    #[serde(default)]
    pub album_artist_tag: Option<String>,
    /// Compilation flag (`COMPILATION`, iTunes `cpil`, ID3 `TCMP`).
    #[sqlx(default)]
    #[serde(default)]
    pub is_compilation: Option<bool>,
    /// FLAC STREAMINFO audio MD5 (hex), `None` for other formats or when not set.
    #[sqlx(default)]
    #[serde(default)]
    pub audio_md5: Option<String>,
    /// Release year from the track's tags, `None` when absent.
    #[sqlx(default)]
    #[serde(default)]
    pub year: Option<i64>,
    /// Composers from the tags, several joined with `; `.
    #[sqlx(default)]
    #[serde(default)]
    pub composer: Option<String>,
    /// Download/origin marker (`None` = local file, `Some("ytdlp")` = downloaded via yt-dlp).
    #[sqlx(default)]
    #[serde(default)]
    pub source: Option<String>,
    /// Source URL recorded when the track was downloaded.
    #[sqlx(default)]
    #[serde(default)]
    pub source_url: Option<String>,
    /// Tells the embedded picture apart from those of other songs, `None` when there is none.
    #[sqlx(default)]
    #[serde(default)]
    pub cover_hash: Option<String>,
}

/// The tags re-read for a row that an older scanner wrote.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RefreshedTags {
    pub track_id: i64,
    pub genre: Option<String>,
    pub year: Option<i64>,
    pub composer: Option<String>,
    pub cover_hash: Option<String>,
    pub tag_version: i64,
}

impl TrackRecord {
    /// Builds a playback queue item from a library record.
    /// `album_title` is the album title (from the `albums` table), not the album artist.
    pub fn to_queue_item(&self, album_title: Option<String>) -> domain::queue::QueueItem {
        domain::queue::QueueItem {
            id: format!("track-{}", self.id),
            track_id: Some(self.id),
            uri: self.path.clone(),
            title: self.title.clone(),
            artist: self.artist.clone(),
            album: album_title,
            duration_ms: self.duration_ms.max(0) as u64,
        }
    }
}

/// A group of potential duplicates of a track in the library.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DuplicateGroup {
    pub key: String,
    pub count: usize,
    pub tracks: Vec<TrackRecord>,
}

/// An album record in the database.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, PartialEq)]
pub struct AlbumRecord {
    pub id: i64,
    pub title: String,
    pub album_artist: String,
    pub year: Option<i64>,
    pub cover_path: Option<String>,
    pub release_mbid: Option<String>,
    pub remote_cover_url: Option<String>,
}

/// Album metadata together with track count and sample track titles for online cover
/// disambiguation and background high-confidence matching.
///
/// Without an `ALBUMARTIST` tag the scanner splits one release into one album per track artist
/// (e.g. an anime OST with guest vocalists). The counts, samples and MBID below therefore cover the
/// album **plus its split siblings**: albums with the same title whose tracks share a folder.
#[derive(Debug, Clone, PartialEq)]
pub struct AlbumCoverLookupContext {
    pub album: AlbumRecord,
    /// Tracks of this album and of its split siblings, i.e. the size of the whole release.
    pub track_count: usize,
    /// Own tracks first, then tracks of split siblings (at most 5 in total).
    pub sample_tracks: Vec<String>,
    /// The album's own `release_mbid`, or the first one a split sibling carries.
    pub release_mbid: Option<String>,
}

/// An artist record in the database.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, PartialEq)]
pub struct ArtistRecord {
    pub id: i64,
    pub name: String,
}

/// A DSP preset record in the database.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow, PartialEq)]
pub struct DspPresetRecord {
    pub id: i64,
    pub name: String,
    pub engine: String,
    pub pitch_semitones: f64,
    pub tempo_ratio: f64,
    pub rate_ratio: f64,
}

/// Input for storing a chord analysis result in the cache.
#[derive(Debug, Clone)]
pub struct NewTrackChords<'a> {
    pub track_id: i64,
    pub file_hash: &'a str,
    pub analyzer_version: &'a str,
    pub beat_grid_json: &'a str,
    pub chords_json: &'a str,
    pub bpm: Option<f64>,
    pub musical_key: Option<&'a str>,
    pub camelot: Option<&'a str>,
}

/// A cached chord analysis result.
/// The `bpm`, `musical_key` and `camelot` fields are empty for entries from before migration v2.
#[derive(Debug, Clone, FromRow, PartialEq)]
pub struct CachedTrackChords {
    pub file_hash: String,
    pub analyzer_version: String,
    pub beat_grid_json: String,
    pub chords_json: String,
    pub user_overrides_json: Option<String>,
    pub bpm: Option<f64>,
    pub musical_key: Option<String>,
    pub camelot: Option<String>,
}

/// A cached note transcription.
/// `bpm` is empty for entries from before migration v2.
#[derive(Debug, Clone, FromRow, PartialEq)]
pub struct CachedTrackTranscription {
    pub file_hash: String,
    pub analyzer_version: String,
    pub notes_json: String,
    pub bpm: Option<f64>,
}

/// A cached spectral waveform profile (`track_waveforms`).
#[derive(Debug, Clone, FromRow, PartialEq)]
pub struct CachedTrackWaveform {
    pub sample_count: i64,
    pub peaks_json: String,
    pub bands_json: String,
    pub analyzer_version: String,
    pub file_modified_time: i64,
}

/// Prepared scanned track payload for batched database persistence.
#[derive(Debug, Clone)]
pub struct ScannedTrack {
    pub record: TrackRecord,
    pub album_title: String,
    pub album_artist: String,
    pub year: Option<i64>,
    pub cover_path: Option<String>,
    pub release_mbid: Option<String>,
}

/// Lightweight index entry loaded once per library scan for skip and stale detection.
#[derive(Debug, Clone)]
pub struct TrackScanEntry {
    pub id: i64,
    pub album_id: Option<i64>,
    pub file_size: i64,
    pub modified_time: i64,
    pub tag_version: i64,
    pub visited: bool,
}

/// Playback queue cursor/mode subset persisted independently from `items`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QueueCursorState {
    pub current_index: Option<usize>,
    pub loop_mode: domain::queue::LoopMode,
    pub shuffle: bool,
    pub shuffle_cursor: usize,
    /// Where the playing track sat in the play order after it was removed from the queue.
    #[serde(default)]
    pub vacated_slot: Option<usize>,
}

/// Snapshot of one play event, written by [`crate::Database::upsert_play_event`].
///
/// The same `play_key` is sent repeatedly while a track plays (every flush); the listened time
/// only grows and the end fields are filled in once, so replays and reordering are harmless.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlayEventUpsert {
    pub play_key: String,
    pub track_id: i64,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub utc_offset_min: i32,
    pub listened_ms: i64,
    pub track_duration_ms: i64,
    pub end_position_ms: Option<i64>,
    pub end_reason: Option<String>,
    pub counted: bool,
    pub seek_count: i64,
    pub pause_count: i64,
    pub shuffle: bool,
    pub loop_mode: Option<String>,
    pub dsp_engine: Option<String>,
    pub tempo_ratio: Option<f64>,
    pub pitch_semitones: Option<f64>,
    pub eq_enabled: bool,
    pub stems_active: bool,
}

impl From<&domain::listening::PlayUpdate> for PlayEventUpsert {
    fn from(u: &domain::listening::PlayUpdate) -> Self {
        Self {
            play_key: u.play_key.clone(),
            track_id: u.track_id,
            started_at: u.started_at,
            ended_at: u.ended_at,
            utc_offset_min: u.utc_offset_min,
            listened_ms: u.listened_ms as i64,
            track_duration_ms: u.track_duration_ms as i64,
            end_position_ms: u.end_position_ms.map(|p| p as i64),
            end_reason: u.end_reason.map(|r| r.as_str().to_string()),
            counted: u.counted,
            seek_count: i64::from(u.seek_count),
            pause_count: i64::from(u.pause_count),
            shuffle: u.shuffle,
            loop_mode: Some(u.loop_mode.as_str().to_string()),
            dsp_engine: Some(u.dsp_engine.clone()),
            tempo_ratio: Some(u.tempo_ratio),
            pitch_semitones: Some(u.pitch_semitones),
            eq_enabled: u.eq_enabled,
            stems_active: u.stems_active,
        }
    }
}

/// Result of a play-event write: what changed on the track row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlayEventOutcome {
    pub track_id: i64,
    /// `true` only for the single write that moved the event from not counted to counted.
    pub newly_counted: bool,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
}

/// New values of a track's tags. A missing `album_title` leaves the track in its album; every
/// other missing value clears the field.
#[derive(Debug, Clone, Copy, Default)]
pub struct TrackMetadataUpdate<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub album_artist: Option<&'a str>,
    pub track_no: Option<i64>,
    pub disc_no: Option<i64>,
    pub album_title: Option<&'a str>,
    pub year: Option<i64>,
    pub genre: Option<&'a str>,
    pub composer: Option<&'a str>,
}

/// How many library tracks use one file format.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryFormatCount {
    /// Upper-case format name; `OTHER` when the file has none.
    pub format: String,
    pub count: i64,
}

/// What the library is made of: tracks per format, largest first.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryComposition {
    pub total_tracks: i64,
    pub formats: Vec<LibraryFormatCount>,
}

/// The fields harmonic mixing ranks a track by.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, FromRow)]
pub struct MixCandidate {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album_id: Option<i64>,
    pub bpm: Option<f64>,
    pub initial_key: Option<String>,
}
