//! Changes to tracks that are already in the library, and their removal.

use crate::sql_helpers::{
    SQLITE_IN_CHUNK, in_placeholders, prune_empty_album_conn, prune_empty_albums_conn,
};
use crate::{Database, StorageError, TrackMetadataUpdate};
use domain::album_grouping::UNKNOWN_ALBUM;
use std::collections::HashSet;

impl Database {
    /// Updates a track's detected or manually set BPM and musical key.
    pub async fn update_track_key_bpm(
        &self,
        track_id: i64,
        bpm: f64,
        initial_key: &str,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET bpm = ?1, initial_key = ?2 WHERE id = ?3;")
            .bind(bpm)
            .bind(initial_key)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Updates a track's computed ReplayGain values (Track Gain and Track Peak).
    pub async fn update_track_replaygain(
        &self,
        track_id: i64,
        track_gain: f64,
        track_peak: f64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "UPDATE tracks SET replaygain_track_gain = ?1, replaygain_track_peak = ?2 WHERE id = ?3;",
        )
        .bind(track_gain)
        .bind(track_peak)
        .bind(track_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Links a track to an album.
    pub async fn link_track_to_album(
        &self,
        track_id: i64,
        album_id: i64,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET album_id = ?1 WHERE id = ?2;")
            .bind(album_id)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Removes a track record from the database (e.g. during deduplication) and
    /// prunes its album if no tracks remain in it.
    pub async fn delete_track(&self, track_id: i64) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let album_id: Option<i64> =
            sqlx::query_scalar("SELECT album_id FROM tracks WHERE id = ?1 LIMIT 1;")
                .bind(track_id)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();
        sqlx::query("DELETE FROM tracks WHERE id = ?1;")
            .bind(track_id)
            .execute(&mut *tx)
            .await?;
        if let Some(aid) = album_id {
            prune_empty_album_conn(&mut tx, aid).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Updates a track's file path in the database after a rename / move on disk.
    pub async fn update_track_path(
        &self,
        track_id: i64,
        new_path: &str,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET path = ?1 WHERE id = ?2;")
            .bind(new_path)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Deletes tracks by `(track_id, album_id)` in chunked statements inside one transaction
    /// and prunes any touched albums that become empty.
    pub async fn delete_tracks_by_ids(
        &self,
        entries: &[(i64, Option<i64>)],
    ) -> Result<usize, StorageError> {
        if entries.is_empty() {
            return Ok(0);
        }

        let stale_ids: Vec<i64> = entries.iter().map(|(id, _)| *id).collect();
        let touched_albums: HashSet<i64> = entries.iter().filter_map(|(_, aid)| *aid).collect();

        let mut tx = self.pool.begin().await?;
        let mut removed = 0usize;
        for chunk in stale_ids.chunks(SQLITE_IN_CHUNK) {
            let placeholders = in_placeholders(chunk.len());
            let sql = format!("DELETE FROM tracks WHERE id IN ({placeholders});");
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
            for id in chunk {
                query = query.bind(id);
            }
            removed += query.execute(&mut *tx).await?.rows_affected() as usize;
        }
        prune_empty_albums_conn(&mut tx, &Vec::from_iter(touched_albums)).await?;
        tx.commit().await?;
        Ok(removed)
    }

    /// Updates a track's metadata in the SQLite database.
    pub async fn update_track_metadata(
        &self,
        track_id: i64,
        update: &TrackMetadataUpdate<'_>,
    ) -> Result<(), StorageError> {
        let TrackMetadataUpdate {
            title,
            artist,
            album_artist,
            track_no,
            disc_no,
            album_title,
            year,
            genre,
            composer,
        } = *update;
        let mut tx = self.pool.begin().await?;
        let old_album_id: Option<i64> =
            sqlx::query_scalar("SELECT album_id FROM tracks WHERE id = ?1 LIMIT 1;")
                .bind(track_id)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();

        // Without an album the song goes where a scan puts an untagged file.
        let al_title = album_title.unwrap_or(UNKNOWN_ALBUM);
        let al_artist = album_artist.unwrap_or(artist);
        let album_id =
            Self::upsert_album_conn(&mut tx, al_title, al_artist, year, None, None).await?;

        let normalized_genre = genre.and_then(|g| domain::genre::join_genres([g]));
        let normalized_composer = composer.and_then(|c| domain::genre::join_genres([c]));

        // Leaves `tag_version` alone: the rest of an outdated row still has to be read from the file.
        sqlx::query(
            r#"
            UPDATE tracks
            SET title = ?1,
                artist = ?2,
                album_artist = ?3,
                album_artist_tag = NULLIF(TRIM(?3), ''),
                album_id = ?4,
                track_no = ?5,
                disc_no = ?6,
                genre = ?7,
                year = ?8,
                composer = ?9
            WHERE id = ?10;
            "#,
        )
        .bind(title)
        .bind(artist)
        .bind(album_artist)
        .bind(album_id)
        .bind(track_no)
        .bind(disc_no)
        .bind(normalized_genre)
        .bind(year)
        .bind(normalized_composer)
        .bind(track_id)
        .execute(&mut *tx)
        .await?;

        if let Some(old_aid) = old_album_id
            && old_aid != album_id
        {
            prune_empty_album_conn(&mut tx, old_aid).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Marks the tracks matching `paths` with an origin marker (e.g. `"ytdlp"`) and optional
    /// source URL. Returns the number of updated rows.
    pub async fn mark_tracks_source(
        &self,
        paths: &[String],
        source: &str,
        source_url: Option<&str>,
    ) -> Result<u64, StorageError> {
        if paths.is_empty() {
            return Ok(0);
        }

        let mut tx = self.pool.begin().await?;
        let mut updated = 0u64;
        for chunk in paths.chunks(SQLITE_IN_CHUNK) {
            let placeholders = in_placeholders(chunk.len());
            let sql = format!(
                "UPDATE tracks SET source = ?, source_url = COALESCE(?, source_url) WHERE path IN ({placeholders});"
            );
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql))
                .bind(source)
                .bind(source_url);
            for path in chunk {
                query = query.bind(path);
            }
            updated += query.execute(&mut *tx).await?.rows_affected();
        }
        tx.commit().await?;
        Ok(updated)
    }
}
