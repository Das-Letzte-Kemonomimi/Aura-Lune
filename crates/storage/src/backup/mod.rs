//! The parts of a backup: what they hold, reading them from the database and restoring them.
//!
//! A backup may be restored on another computer, where songs have other ids and paths. So every
//! part names its songs by an index into [`BackupContents::tracks`], and a restore looks for the
//! same songs in this library ([`Database::match_backup_tracks`]). Those it does not find wait in
//! `pending_restores` until a scan brings them ([`Database::resolve_pending_restores`]).

mod contents;
mod export;
mod matching;
mod pending;
mod restore;
mod setting_class;

use domain::smart_playlist::SmartRules;
use domain::{SoundProfile, Theme};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub use restore::{RestoreMode, RestoreSummary};
pub(crate) use setting_class::settings_of_part;
pub use setting_class::{SettingClass, setting_class};

/// A part of the listener's data that is backed up, restored and reset on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupPart {
    /// App settings and UI preferences.
    Settings,
    /// Equalizers, DSP presets and the sound of each output device.
    Sound,
    Themes,
    /// Playlists and smart playlists.
    Playlists,
    /// Favourites, ratings, bookmarks, cue points and artists merged by hand.
    Favourites,
    /// The listening history and the play counters.
    Plays,
}

impl BackupPart {
    pub const ALL: [Self; 6] = [
        Self::Settings,
        Self::Sound,
        Self::Themes,
        Self::Playlists,
        Self::Favourites,
        Self::Plays,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Settings => "settings",
            Self::Sound => "sound",
            Self::Themes => "themes",
            Self::Playlists => "playlists",
            Self::Favourites => "favourites",
            Self::Plays => "plays",
        }
    }
}

/// A song as a backup describes it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, sqlx::FromRow)]
pub struct BackupTrack {
    pub path: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub disc_no: Option<i64>,
    #[serde(default)]
    pub track_no: Option<i64>,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub audio_md5: Option<String>,
}

/// Everything a backup holds. A part that is `None` was not backed up.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct BackupContents {
    /// The songs the other parts refer to by index.
    pub tracks: Vec<BackupTrack>,
    pub settings: Option<BTreeMap<String, String>>,
    pub sound: Option<SoundPart>,
    pub themes: Option<ThemesPart>,
    pub playlists: Option<PlaylistsPart>,
    pub favourites: Option<FavouritesPart>,
    pub plays: Option<PlaysPart>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SoundPart {
    pub settings: BTreeMap<String, String>,
    pub presets: Vec<BackupPreset>,
    pub devices: Vec<BackupDevice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct BackupPreset {
    pub name: String,
    pub engine: String,
    pub pitch_semitones: f64,
    pub tempo_ratio: f64,
    pub rate_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackupDevice {
    pub device: String,
    pub label: String,
    pub profile: SoundProfile,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ThemesPart {
    /// Id of the theme in use.
    pub active: Option<String>,
    pub themes: Vec<Theme>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlaylistsPart {
    pub playlists: Vec<BackupPlaylist>,
    pub smart_playlists: Vec<BackupSmartPlaylist>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BackupPlaylist {
    pub name: String,
    pub description: String,
    pub pinned: bool,
    pub created_at: i64,
    /// File name of the custom cover.
    pub cover: Option<String>,
    /// Indexes into [`BackupContents::tracks`], in playlist order.
    pub tracks: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackupSmartPlaylist {
    pub name: String,
    pub rules: SmartRules,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct FavouritesPart {
    pub tracks: Vec<OfTrack<TrackFavourites>>,
    pub merged_artists: Vec<BackupArtistMerge>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupArtistMerge {
    pub name: String,
    pub into: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlaysPart {
    pub tracks: Vec<OfTrack<TrackPlays>>,
}

/// The data of one song; `track` is an index into [`BackupContents::tracks`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfTrack<T> {
    pub track: usize,
    #[serde(flatten)]
    pub data: T,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct TrackFavourites {
    pub favorite: bool,
    pub rating: i64,
    /// Where playback was left.
    pub resume: Option<BackupResumePoint>,
    pub cue_points: Vec<BackupCuePoint>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupResumePoint {
    pub position_ms: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupCuePoint {
    pub name: String,
    pub position_ms: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TrackPlays {
    pub play_count: i64,
    pub total_play_time_ms: i64,
    pub last_played_at: Option<i64>,
    pub events: Vec<BackupPlayEvent>,
}

/// One row of `play_events` without its ids.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
#[serde(default)]
pub struct BackupPlayEvent {
    pub play_key: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub utc_offset_min: i64,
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
    pub source_kind: Option<String>,
    pub source_id: Option<String>,
}
