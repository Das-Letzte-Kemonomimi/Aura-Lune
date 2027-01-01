use serde::{Deserialize, Serialize};

/// Multi-point time marker (bookmark / cue point) inside a track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackBookmark {
    pub id: i64,
    pub track_id: i64,
    pub name: String,
    pub position_ms: u64,
    pub created_at: i64,
}

/// How far before the end of a track a saved or bookmarked position may resume.
pub const RESUME_END_MARGIN_MS: u64 = 500;

/// Keeps a resume position (session restore, bookmark, "continue where you left off") inside the
/// track, a margin short of its end: a position at or past the end would end the track at once and
/// skip it. A duration of 0 means unknown, and leaves the position as it is.
pub fn clamp_resume_position_ms(position_ms: u64, duration_ms: u64) -> u64 {
    if duration_ms == 0 {
        return position_ms;
    }
    position_ms.min(duration_ms.saturating_sub(RESUME_END_MARGIN_MS))
}
