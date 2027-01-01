//! Pieces of SQL and row mapping that several modules share.

use crate::{StorageError, TrackRecord};
use domain::album_grouping::UNKNOWN_ALBUM;
use serde::Serialize;
use serde::de::DeserializeOwned;
use sqlx::sqlite::SqliteRow;
use sqlx::{FromRow, Row, SqliteConnection};

pub(crate) fn unix_now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

/// A unit variant of an enum as text: its name in JSON.
pub(crate) fn enum_text(value: impl Serialize) -> Result<String, StorageError> {
    Ok(serde_json::from_value(serde_json::to_value(value)?)?)
}

/// The variant with this name; `None` when this version does not know it.
pub(crate) fn enum_from_text<T: DeserializeOwned>(text: String) -> Option<T> {
    serde_json::from_value(text.into()).ok()
}

/// Start of a query whose rows [`track_with_album_from_row`] reads.
pub(crate) const SELECT_TRACK_WITH_ALBUM: &str =
    "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id";

/// A track and the title of its album.
pub(crate) fn track_with_album_from_row(
    row: &SqliteRow,
) -> Result<(TrackRecord, Option<String>), StorageError> {
    Ok((
        TrackRecord::from_row(row)?,
        row.try_get("__album_title").ok(),
    ))
}

/// Joins a track (`t`) to its canonical primary artists (`ta`, `ar`): one row for each.
pub(crate) const PRIMARY_ARTIST_JOIN: &str = "LEFT JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'primary' \
     LEFT JOIN artists ar ON ar.id = ta.artist_id";

/// Name of an artist joined by [`PRIMARY_ARTIST_JOIN`]. A track without credits has its raw tag.
pub(crate) const ARTIST_NAME: &str = "COALESCE(ar.name, TRIM(t.artist))";

/// The one artist a track (`t`) is listed under: its first primary artist, else its raw tag.
pub(crate) const FIRST_ARTIST: &str = "COALESCE((SELECT ar.name FROM track_artists ta \
     JOIN artists ar ON ar.id = ta.artist_id \
     WHERE ta.track_id = t.id AND ta.role = 'primary' ORDER BY ta.position LIMIT 1), TRIM(t.artist))";

/// Whether a primary artist of the track (`t`) has the bound name. Binds the name twice.
pub(crate) const HAS_ARTIST: &str = "(t.id IN (SELECT ta.track_id FROM artists ar \
     JOIN track_artists ta ON ta.artist_id = ar.id AND ta.role = 'primary' WHERE ar.name = ?) \
     OR (TRIM(t.artist) = ? AND NOT EXISTS (SELECT 1 FROM track_artists ta \
     WHERE ta.track_id = t.id AND ta.role = 'primary')))";

/// Deletes those of the albums that have no tracks left.
pub(crate) async fn prune_empty_albums_conn(
    conn: &mut SqliteConnection,
    album_ids: &[i64],
) -> Result<(), StorageError> {
    if album_ids.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "DELETE FROM albums WHERE albums.id IN (SELECT value FROM json_each(?1))
         AND NOT EXISTS (SELECT 1 FROM tracks WHERE tracks.album_id = albums.id);",
    )
    .bind(serde_json::to_string(album_ids)?)
    .execute(conn)
    .await?;
    Ok(())
}

/// Deletes tracks, and the albums that have none left after it. Returns how many tracks there were.
pub(crate) async fn delete_tracks_conn(
    conn: &mut SqliteConnection,
    track_ids: &[i64],
) -> Result<usize, StorageError> {
    let ids = serde_json::to_string(track_ids)?;
    let albums: Vec<i64> = sqlx::query_scalar(
        "SELECT DISTINCT album_id FROM tracks
         WHERE id IN (SELECT value FROM json_each(?1)) AND album_id IS NOT NULL;",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?;
    let deleted = sqlx::query("DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?1));")
        .bind(&ids)
        .execute(&mut *conn)
        .await?;
    prune_empty_albums_conn(conn, &albums).await?;
    Ok(deleted.rows_affected() as usize)
}

/// Whether the songs of album `a` have different embedded pictures. The index on
/// `(album_id, cover_hash)` answers both halves with one step each.
pub(crate) const MIXED_COVERS_SQL: &str = "COALESCE(\
     (SELECT MIN(cover_hash) FROM tracks WHERE album_id = a.id) \
     <> (SELECT MAX(cover_hash) FROM tracks WHERE album_id = a.id), 0)";

/// Whether song `t` shows its own cover instead of that of its album `a`: it has no album, or its
/// album has different pictures and it has one. `trackCoverUrl` in the UI follows the same rule.
pub(crate) fn own_cover_sql() -> String {
    format!(
        "(LOWER(TRIM(COALESCE(a.title, ''))) = LOWER('{UNKNOWN_ALBUM}') \
         OR (t.cover_hash IS NOT NULL AND {MIXED_COVERS_SQL}))"
    )
}
