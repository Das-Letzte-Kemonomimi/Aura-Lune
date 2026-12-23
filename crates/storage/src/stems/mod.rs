mod mixes;
mod projects;

use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError};
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqliteConnection};
use std::collections::HashMap;

use mixes::write_channels;

impl Database {
    // =========================================================================
    // STEM SEPARATION AND MULTITRACK PROJECTS
    // =========================================================================

    /// Stores the metadata of separated stem tracks.
    pub async fn save_stem_tracks(
        &self,
        data: &domain::analysis::StemSeparationData,
    ) -> Result<(), StorageError> {
        let now = unix_now_secs();
        sqlx::query(
            r#"
            INSERT INTO stem_tracks (
                track_id, file_hash, model_name, stems_dir,
                vocals_path, drums_path, bass_path, other_path,
                piano_path, guitar_path, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11);
            "#,
        )
        .bind(data.track_id)
        .bind(&data.file_hash)
        .bind(&data.model_name)
        .bind(&data.stems_dir)
        .bind(&data.vocals_path)
        .bind(&data.drums_path)
        .bind(&data.bass_path)
        .bind(&data.other_path)
        .bind(&data.piano_path)
        .bind(&data.guitar_path)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Returns the separated tracks of a track.
    pub async fn get_stem_tracks(
        &self,
        track_id: i64,
    ) -> Result<Option<domain::analysis::StemSeparationData>, StorageError> {
        let row = sqlx::query(
            r#"
            SELECT track_id, file_hash, model_name, stems_dir,
                   vocals_path, drums_path, bass_path, other_path,
                   piano_path, guitar_path
            FROM stem_tracks WHERE track_id = ?1 ORDER BY id DESC LIMIT 1;
            "#,
        )
        .bind(track_id)
        .fetch_optional(&self.pool)
        .await?;

        Ok(row.map(|r| domain::analysis::StemSeparationData {
            track_id: r.get(0),
            file_hash: r.get(1),
            model_name: r.get(2),
            stems_dir: r.get(3),
            vocals_path: r.get(4),
            drums_path: r.get(5),
            bass_path: r.get(6),
            other_path: r.get(7),
            piano_path: r.get(8),
            guitar_path: r.get(9),
        }))
    }

    /// Removes the record and the linked stems of a track.
    pub async fn delete_stem_tracks(&self, track_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM stem_tracks WHERE track_id = ?1;")
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
