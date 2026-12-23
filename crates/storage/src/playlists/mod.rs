//! Playlists, playlist tracks and the playback queue state.

mod covers;
mod crud;
mod entries;
mod queue_state;

use crate::sql_helpers::unix_now_secs;
use crate::{Database, QueueCursorState, StorageError, TrackRecord};
use sqlx::Row;
use std::collections::{BTreeSet, HashMap};

async fn touch_playlist_conn(
    conn: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    now: i64,
) -> Result<(), StorageError> {
    sqlx::query("UPDATE playlists SET updated_at = ?1 WHERE id = ?2;")
        .bind(now)
        .bind(playlist_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Inserts `track_ids` in order at positions `first_position..`, in one statement.
async fn append_playlist_entries(
    tx: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    track_ids: &[i64],
    first_position: i64,
) -> Result<(), StorageError> {
    // The keys of a JSON array are its indexes.
    sqlx::query(
        "INSERT INTO playlist_tracks (playlist_id, track_id, position)
         SELECT ?1, value, ?3 + key FROM json_each(?2);",
    )
    .bind(playlist_id)
    .bind(serde_json::to_string(track_ids)?)
    .bind(first_position)
    .execute(tx)
    .await?;
    Ok(())
}

/// Rewrites a playlist as `track_ids` at positions `0..n`. The primary key includes `track_id` and
/// `position`, so rewriting the rows is simpler and safer than shifting positions in place.
async fn write_playlist_entries(
    tx: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    track_ids: &[i64],
) -> Result<(), StorageError> {
    sqlx::query("DELETE FROM playlist_tracks WHERE playlist_id = ?1;")
        .bind(playlist_id)
        .execute(&mut *tx)
        .await?;
    append_playlist_entries(tx, playlist_id, track_ids, 0).await?;
    touch_playlist_conn(tx, playlist_id, unix_now_secs()).await?;
    Ok(())
}
