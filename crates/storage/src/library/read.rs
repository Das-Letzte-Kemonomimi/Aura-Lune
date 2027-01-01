//! Lists, counts and single records.

use crate::sql_helpers::{SELECT_TRACK_WITH_ALBUM, own_cover_sql, track_with_album_from_row};
use crate::{AlbumRecord, Database, DuplicateGroup, StorageError, TrackRecord, TrackScanEntry};
use sqlx::{FromRow, Row};
use std::collections::HashMap;

impl Database {
    /// Returns the stored BPM and musical key of a track.
    pub async fn get_track_key_bpm(
        &self,
        track_id: i64,
    ) -> Result<Option<(f64, String)>, StorageError> {
        Ok(sqlx::query_as(
            "SELECT bpm, initial_key FROM tracks
             WHERE id = ?1 AND bpm IS NOT NULL AND initial_key IS NOT NULL;",
        )
        .bind(track_id)
        .fetch_optional(&self.pool)
        .await?)
    }

    /// Loads track IDs, file sizes, and modification times keyed by path for incremental scans.
    pub async fn track_scan_index(&self) -> Result<HashMap<String, TrackScanEntry>, StorageError> {
        let rows =
            sqlx::query("SELECT id, path, file_size, modified_time, tag_version FROM tracks;")
                .fetch_all(&self.pool)
                .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    r.get("path"),
                    TrackScanEntry {
                        id: r.get("id"),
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
        let rows: Vec<(String, String, bool)> = sqlx::query_as(
            "SELECT title, album_artist, COALESCE(cover_path, '') != '' FROM albums;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(title, artist, has_cover)| ((title, artist), has_cover))
            .collect())
    }

    /// Maps track paths to their `album_id` for albums that currently have no cover path.
    pub async fn track_album_ids_without_cover(
        &self,
    ) -> Result<HashMap<String, i64>, StorageError> {
        let rows: Vec<(String, i64)> = sqlx::query_as(
            "SELECT t.path, a.id FROM tracks t JOIN albums a ON a.id = t.album_id
             WHERE COALESCE(a.cover_path, '') = '';",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().collect())
    }

    /// Bulk-loads tracks and their album titles by track ID.
    pub async fn get_tracks_with_album_by_ids(
        &self,
        ids: &[i64],
    ) -> Result<HashMap<i64, (TrackRecord, Option<String>)>, StorageError> {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SELECT_TRACK_WITH_ALBUM} WHERE t.id IN (SELECT value FROM json_each(?1));"
        )))
        .bind(serde_json::to_string(ids)?)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|row| {
                let found = track_with_album_from_row(row)?;
                Ok((found.0.id, found))
            })
            .collect()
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

    /// Returns the total number of tracks in the library.
    pub async fn count_tracks(&self) -> Result<i64, StorageError> {
        let count = sqlx::query_scalar("SELECT COUNT(*) FROM tracks;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count)
    }

    /// Returns the total number of albums in the library.
    pub async fn count_albums(&self) -> Result<i64, StorageError> {
        let count = sqlx::query_scalar("SELECT COUNT(*) FROM albums;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count)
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
        let album = match track.album_id {
            Some(id) => self.get_album_by_id(id).await.ok().flatten(),
            None => None,
        };
        track.to_queue_item(album.map(|album| album.title))
    }

    /// The file of a track and the cover of its album, left out when the song shows its own cover.
    pub async fn get_track_cover_paths(
        &self,
        track_id: i64,
    ) -> Result<Option<(String, Option<String>)>, StorageError> {
        let own_cover = own_cover_sql();
        let row = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT t.path, CASE WHEN {own_cover} THEN NULL ELSE a.cover_path END \
             FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id = ?1;"
        )))
        .bind(track_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row)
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
            SELECT t.*, d.nt AS dup_title, d.na AS dup_artist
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
                    count: 0,
                    tracks: Vec::new(),
                });
                current_key = Some(key);
            }
            if let Some(group) = groups.last_mut() {
                group.count += 1;
                group.tracks.push(track);
            }
        }

        Ok(groups)
    }
}
