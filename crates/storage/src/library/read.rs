//! Lists, counts and single records.

use crate::sql_helpers::{
    SELECT_TRACK_WITH_ALBUM, SQLITE_IN_CHUNK, in_placeholders, track_with_album_from_row,
};
use crate::{
    AlbumRecord, ArtistRecord, Database, DuplicateGroup, StorageError, TrackRecord, TrackScanEntry,
};
use domain::album_grouping::is_placeholder_album;
use sqlx::{FromRow, Row};
use std::collections::{HashMap, HashSet};

impl Database {
    /// Returns the stored BPM and musical key of a track.
    pub async fn get_track_key_bpm(
        &self,
        track_id: i64,
    ) -> Result<Option<(f64, String)>, StorageError> {
        let row = sqlx::query("SELECT bpm, initial_key FROM tracks WHERE id = ?1 LIMIT 1;")
            .bind(track_id)
            .fetch_optional(&self.pool)
            .await?;
        if let Some(r) = row {
            let bpm: Option<f64> = r.try_get("bpm").ok();
            let key: Option<String> = r.try_get("initial_key").ok();
            if let (Some(b), Some(k)) = (bpm, key) {
                return Ok(Some((b, k)));
            }
        }
        Ok(None)
    }

    /// Loads track IDs, album IDs, file sizes, and modification times keyed by path for incremental scans.
    pub async fn track_scan_index(&self) -> Result<HashMap<String, TrackScanEntry>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, path, album_id, file_size, modified_time, tag_version FROM tracks;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    r.get("path"),
                    TrackScanEntry {
                        id: r.get("id"),
                        album_id: r.get("album_id"),
                        file_size: r.get("file_size"),
                        modified_time: r.get("modified_time"),
                        tag_version: r.get("tag_version"),
                        visited: false,
                    },
                )
            })
            .collect())
    }

    /// Maps `(album_title, album_artist)` to `has_cover` so rescans can skip redundant cover hashing.
    pub async fn album_cover_status_map(
        &self,
    ) -> Result<HashMap<(String, String), bool>, StorageError> {
        let rows = sqlx::query(
            "SELECT title, album_artist, (cover_path IS NOT NULL AND cover_path != '') AS has_cover FROM albums;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    (r.get("title"), r.get("album_artist")),
                    r.get::<i64, _>("has_cover") != 0,
                )
            })
            .collect())
    }

    /// Maps track paths to their `album_id` for albums that currently have no cover path.
    pub async fn track_album_ids_without_cover(
        &self,
    ) -> Result<HashMap<String, i64>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT t.path, a.id AS album_id
            FROM tracks t
            JOIN albums a ON a.id = t.album_id
            WHERE a.cover_path IS NULL OR a.cover_path = '';
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("path"), r.get("album_id")))
            .collect())
    }

    /// Bulk-loads tracks and their album titles by track ID using chunks of 500 parameters.
    pub async fn get_tracks_with_album_by_ids(
        &self,
        ids: &[i64],
    ) -> Result<HashMap<i64, (TrackRecord, Option<String>)>, StorageError> {
        let mut out = HashMap::new();
        if ids.is_empty() {
            return Ok(out);
        }

        let unique: Vec<i64> = {
            let mut seen = HashSet::with_capacity(ids.len());
            ids.iter().copied().filter(|id| seen.insert(*id)).collect()
        };

        for chunk in unique.chunks(SQLITE_IN_CHUNK) {
            let placeholders = in_placeholders(chunk.len());
            let sql = format!("{SELECT_TRACK_WITH_ALBUM} WHERE t.id IN ({placeholders});");
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
            for id in chunk {
                query = query.bind(*id);
            }
            let rows = query.fetch_all(&self.pool).await?;
            for row in rows {
                let (record, album_title) = track_with_album_from_row(&row)?;
                out.insert(record.id, (record, album_title));
            }
        }

        Ok(out)
    }

    /// Returns a track and its optional album title in one `LEFT JOIN` query by track ID.
    pub async fn get_track_with_album_by_id(
        &self,
        id: i64,
    ) -> Result<Option<(TrackRecord, Option<String>)>, StorageError> {
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SELECT_TRACK_WITH_ALBUM} WHERE t.id = ?1 LIMIT 1;"
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(track_with_album_from_row).transpose()
    }

    /// Returns a track by its ID.
    pub async fn get_track_by_id(&self, id: i64) -> Result<Option<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>("SELECT * FROM tracks WHERE id = ?1 LIMIT 1;")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;

        Ok(res)
    }

    /// Returns every track in the library.
    pub async fn list_tracks(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks ORDER BY artist, album_id, track_no, title;",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(res)
    }

    /// Returns every album in the library.
    pub async fn list_albums(&self) -> Result<Vec<AlbumRecord>, StorageError> {
        let res = sqlx::query_as::<_, AlbumRecord>(
            "SELECT * FROM albums ORDER BY album_artist, year, title;",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(res)
    }

    /// The first track in `list_tracks` order along with its optional album title.
    pub async fn first_track_with_album(
        &self,
    ) -> Result<Option<(TrackRecord, Option<String>)>, StorageError> {
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SELECT_TRACK_WITH_ALBUM} ORDER BY t.artist, t.album_id, t.track_no, t.title LIMIT 1;"
        )))
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(track_with_album_from_row).transpose()
    }

    /// The first track in `list_tracks` order (without loading the whole library).
    pub async fn first_track(&self) -> Result<Option<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks ORDER BY artist, album_id, track_no, title LIMIT 1;",
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns the total number of tracks in the library.
    pub async fn count_tracks(&self) -> Result<i64, StorageError> {
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tracks;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count.0)
    }

    /// Returns the total number of albums in the library.
    pub async fn count_albums(&self) -> Result<i64, StorageError> {
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM albums;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count.0)
    }

    /// Asks SQLite whether the database file is damaged. Returns the problems it found, at most ten;
    /// empty means intact. Reads the whole file, so call it only when the user asks.
    pub async fn quick_check(&self) -> Result<Vec<String>, StorageError> {
        let rows: Vec<String> = sqlx::query_scalar("PRAGMA quick_check(10);")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().filter(|row| row != "ok").collect())
    }

    /// Returns an album by its ID.
    pub async fn get_album_by_id(&self, id: i64) -> Result<Option<AlbumRecord>, StorageError> {
        let res = sqlx::query_as::<_, AlbumRecord>("SELECT * FROM albums WHERE id = ?1 LIMIT 1;")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;

        Ok(res)
    }

    /// Builds a queue item for a track, filling in the album title from the `albums` table.
    pub async fn queue_item_for_track(&self, track: &TrackRecord) -> domain::queue::QueueItem {
        let album_title = match track.album_id {
            Some(id) => self
                .get_album_by_id(id)
                .await
                .ok()
                .flatten()
                .map(|a| a.title),
            None => None,
        };
        track.to_queue_item(album_title)
    }

    /// The file of a track and the cover of its album. A song without an album gets no album cover:
    /// it would be the cover of another song.
    pub async fn get_track_cover_paths(
        &self,
        track_id: i64,
    ) -> Result<Option<(String, Option<String>)>, StorageError> {
        let row: Option<(String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT t.path, a.cover_path, a.title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id = ?1;",
        )
        .bind(track_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|(path, cover, album)| {
            let is_placeholder = album.is_some_and(|title| is_placeholder_album(&title));
            (path, cover.filter(|_| !is_placeholder))
        }))
    }

    /// Returns every artist.
    pub async fn list_artists(&self) -> Result<Vec<ArtistRecord>, StorageError> {
        let res = sqlx::query_as::<_, ArtistRecord>("SELECT * FROM artists ORDER BY name;")
            .fetch_all(&self.pool)
            .await?;

        Ok(res)
    }

    /// Finds groups of potential duplicate tracks in the library by normalised title and artist.
    pub async fn find_duplicate_tracks(&self) -> Result<Vec<DuplicateGroup>, StorageError> {
        // One query instead of a separate query per duplicate group (N+1).
        // SQLite computes the group key (LOWER/TRIM), so grouping matches the HAVING exactly.
        let rows = sqlx::query(
            r#"
            WITH dups AS (
                SELECT LOWER(TRIM(title)) AS nt, LOWER(TRIM(artist)) AS na, COUNT(*) AS cnt
                FROM tracks
                WHERE title != '' AND artist != ''
                GROUP BY LOWER(TRIM(title)), LOWER(TRIM(artist))
                HAVING cnt > 1
            )
            SELECT t.*, d.nt AS dup_title, d.na AS dup_artist, d.cnt AS dup_count
            FROM tracks t
            JOIN dups d ON LOWER(TRIM(t.title)) = d.nt AND LOWER(TRIM(t.artist)) = d.na
            ORDER BY d.cnt DESC, d.nt ASC, d.na ASC,
                     t.format ASC, t.bit_depth DESC, t.sample_rate DESC, t.file_size DESC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut groups: Vec<DuplicateGroup> = Vec::new();
        let mut current_key: Option<(String, String)> = None;
        for row in rows {
            let key: (String, String) = (row.get("dup_title"), row.get("dup_artist"));
            let track = TrackRecord::from_row(&row)?;
            if current_key.as_ref() != Some(&key) {
                groups.push(DuplicateGroup {
                    key: format!("{} — {}", track.artist, track.title),
                    count: row.get::<i64, _>("dup_count") as usize,
                    tracks: Vec::new(),
                });
                current_key = Some(key);
            }
            if let Some(group) = groups.last_mut() {
                group.tracks.push(track);
            }
        }

        Ok(groups)
    }
}
