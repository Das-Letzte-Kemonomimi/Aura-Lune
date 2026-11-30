//! Commands for the Stats dashboard and the Recap story: ranges, comparisons and per-track history.

use super::error::CommandError;
use crate::AppState;
use domain::recap_range::{self, RecapRange};
use storage::{RecapDto, TrackListeningStatsDto};
use tauri::State;

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

/// A UTC offset beyond +-14 h cannot be real; it would only come from a broken caller.
fn validate_offset(utc_offset_min: i32) -> Result<(), CommandError> {
    if (-14 * 60..=14 * 60).contains(&utc_offset_min) {
        return Ok(());
    }
    Err(CommandError::validation(format!(
        "invalid UTC offset: {utc_offset_min} minutes"
    )))
}

/// The recap for a range, with the previous period for comparison.
///
/// `utc_offset_min` is the WebView's current offset (minutes east of UTC); calendar ranges start
/// at local midnight.
#[tauri::command]
pub async fn get_recap(
    range: RecapRange,
    utc_offset_min: i32,
    state: State<'_, AppState>,
) -> Result<RecapDto, CommandError> {
    validate_offset(utc_offset_min)?;
    let now = now_secs();
    let resolved = recap_range::resolve(range, now, utc_offset_min)?;
    state
        .db
        .get_recap(&resolved, utc_offset_min, now)
        .await
        .map_err(CommandError::from)
}

/// First and last play, plays, skips, completion rate and monthly history of one track.
#[tauri::command]
pub async fn get_track_listening_stats(
    track_id: i64,
    utc_offset_min: i32,
    state: State<'_, AppState>,
) -> Result<TrackListeningStatsDto, CommandError> {
    validate_offset(utc_offset_min)?;
    state
        .db
        .get_track_listening_stats(track_id, now_secs(), utc_offset_min)
        .await
        .map_err(CommandError::from)
}
