//! Data shapes returned by [`Database::get_recap`](crate::Database::get_recap) and
//! [`Database::get_track_listening_stats`](crate::Database::get_track_listening_stats).

use crate::TrackRecord;
use serde::{Deserialize, Serialize};

/// Totals for one period; used for the selected range and, for deltas, the previous one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PeriodTotalsDto {
    pub listened_ms: i64,
    /// Counted plays (the track reached the play threshold).
    pub plays: i64,
    pub distinct_tracks: i64,
    pub distinct_artists: i64,
    pub distinct_albums: i64,
    /// Tracks whose first-ever counted play falls in the period.
    pub new_tracks: i64,
    pub new_artists: i64,
    pub active_days: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapTotalsDto {
    #[serde(flatten)]
    pub current: PeriodTotalsDto,
    pub days_in_range: i64,
    pub avg_ms_per_active_day: i64,
    /// `None` for all time and when the previous period has no history to compare with.
    pub prev: Option<PeriodTotalsDto>,
    /// Start of the very first recorded play, in unix seconds.
    pub listening_since: Option<i64>,
}

/// One ranked row in a top-10 list.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TopItemDto {
    /// Track or album id; `None` for artists and genres.
    pub id: Option<i64>,
    pub name: String,
    /// The artist of a track or an album.
    pub subtitle: Option<String>,
    pub plays: i64,
    pub listened_ms: i64,
    /// Share of the range's total listening time, `0.0..=1.0`.
    pub share: f64,
    /// Rank (1-based) in the previous period; `None` means new in the top list.
    pub prev_rank: Option<u32>,
    pub album_id: Option<i64>,
    pub cover_path: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapTopsDto {
    pub tracks: Vec<TopItemDto>,
    pub artists: Vec<TopItemDto>,
    pub albums: Vec<TopItemDto>,
    pub genres: Vec<TopItemDto>,
    /// Listening time of the genres ranked below the top list.
    pub genres_other_ms: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DailyDto {
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
    pub ms: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapRhythmDto {
    /// Listening time per local hour of day (24 entries).
    pub by_hour: Vec<i64>,
    /// Listening time per weekday, Monday first (7 entries).
    pub by_weekday: Vec<i64>,
    /// `heatmap[weekday][hour]`, Monday first.
    pub heatmap: Vec<Vec<i64>>,
    pub daily: Vec<DailyDto>,
    pub peak_hour: Option<u32>,
    /// Monday = 0.
    pub peak_weekday: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LongestSessionDto {
    pub ms: i64,
    pub started_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MostSkippedDto {
    pub track_id: i64,
    pub title: String,
    pub artist: String,
    pub skips: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OnRepeatDto {
    pub track_id: i64,
    pub title: String,
    pub artist: String,
    pub plays: i64,
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapHabitsDto {
    pub sessions: i64,
    pub avg_session_ms: i64,
    pub longest_session: Option<LongestSessionDto>,
    pub longest_streak_days: i64,
    /// The streak that ends on the last day of the range (or the day before it).
    pub current_streak_days: i64,
    /// Skipped plays out of plays that ended deliberately, `0.0..=1.0`.
    pub skip_rate: f64,
    pub completion_rate: f64,
    pub most_skipped_track: Option<MostSkippedDto>,
    /// The most counted plays of one track within a single local day.
    pub on_repeat: Option<OnRepeatDto>,
    /// Share of listening time with shuffle on.
    pub shuffle_share: f64,
    pub first_play: Option<i64>,
    pub last_play: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BpmBucketDto {
    /// Lower bound of the 10-BPM bucket.
    pub start: i64,
    pub plays: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct KeyCountDto {
    /// Camelot notation, for example `8B`.
    pub key: String,
    pub plays: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DecadeDto {
    pub decade: i64,
    pub plays: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ReleaseYearDto {
    pub year: i64,
    pub plays: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapSoundDto {
    pub bpm_histogram: Vec<BpmBucketDto>,
    pub avg_bpm: Option<f64>,
    pub keys: Vec<KeyCountDto>,
    pub decades: Vec<DecadeDto>,
    pub release_years: Vec<ReleaseYearDto>,
    pub avg_track_ms: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LabelMsDto {
    pub label: String,
    pub ms: i64,
}

/// Listening time spent with each DSP feature active.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DspUsageDto {
    pub tempo_ms: i64,
    pub pitch_ms: i64,
    pub eq_ms: i64,
    pub stems_ms: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapAudiophileDto {
    pub by_format: Vec<LabelMsDto>,
    /// Share of listening time at 24-bit or above 48 kHz.
    pub hires_share: f64,
    pub sample_rates: Vec<LabelMsDto>,
    pub dsp: DspUsageDto,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MonthCountDto {
    /// `YYYY-MM`.
    pub month: String,
    pub count: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapLibraryDto {
    pub total_tracks: i64,
    pub never_played: i64,
    pub favorites: i64,
    pub rated: i64,
    /// Tracks added per month, the most recent 36 months.
    pub growth: Vec<MonthCountDto>,
    pub forgotten_gems: Vec<TrackRecord>,
}

/// A lifetime play-count milestone reached inside the range.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MilestoneDto {
    /// 100, 500, 1000, 5000 or 10000.
    pub milestone: i64,
    pub track_id: i64,
    pub title: String,
    pub artist: String,
    pub reached_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RecapDto {
    pub from: i64,
    pub to: i64,
    pub totals: RecapTotalsDto,
    pub tops: RecapTopsDto,
    pub rhythm: RecapRhythmDto,
    pub habits: RecapHabitsDto,
    pub sound: RecapSoundDto,
    pub audiophile: RecapAudiophileDto,
    pub library: RecapLibraryDto,
    pub milestones: Vec<MilestoneDto>,
    /// Years with recorded plays, newest first, for the range selector.
    pub available_years: Vec<i32>,
}

/// Listening statistics of a single track (for the track statistics dialog).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TrackListeningStatsDto {
    pub first_played_at: Option<i64>,
    pub last_played_at: Option<i64>,
    pub counted_plays: i64,
    pub skips: i64,
    /// Skipped share of the plays that ended deliberately, `0.0..=1.0`.
    pub skip_rate: f64,
    pub completion_rate: f64,
    pub listened_ms: i64,
    /// Counted plays for each of the last 12 months, oldest first.
    pub plays_per_month: Vec<MonthCountDto>,
    pub best_day: Option<DailyDto>,
}
