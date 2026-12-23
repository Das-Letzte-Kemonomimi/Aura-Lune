//! Migrations v1 to v10.

use crate::schema::COPY_LISTENING_HISTORY_SQL;
use crate::{Database, StorageError};

impl Database {
    /// v1: the statistics/analysis columns in `tracks`, `release_mbid` in `albums` and their indexes.
    ///
    /// Databases from before v1 lack these columns, so their indexes are created only here
    /// (in the first DDL block they would fail initialisation with "no such column").
    /// The whole step is one transaction: a failed ALTER does not mark the database as migrated.
    pub(super) async fn migrate_v1(&self) -> Result<(), StorageError> {
        const TRACK_COLUMNS: &[(&str, &str)] = &[
            ("is_favorite", "BOOLEAN DEFAULT 0"),
            ("play_count", "INTEGER DEFAULT 0"),
            ("last_played_at", "INTEGER"),
            ("total_play_time_ms", "INTEGER DEFAULT 0"),
            ("bpm", "REAL"),
            ("initial_key", "TEXT"),
            ("replaygain_track_gain", "REAL"),
            ("replaygain_track_peak", "REAL"),
            ("rating", "INTEGER DEFAULT 0"),
        ];
        const ALBUM_COLUMNS: &[(&str, &str)] = &[("release_mbid", "TEXT")];

        let mut tx = self.pool.begin().await?;
        for (table, columns) in [("tracks", TRACK_COLUMNS), ("albums", ALBUM_COLUMNS)] {
            let existing: Vec<String> =
                sqlx::query_scalar("SELECT name FROM pragma_table_info(?);")
                    .bind(table)
                    .fetch_all(&mut *tx)
                    .await?;
            for (name, ddl) in columns {
                if existing.iter().any(|c| c == name) {
                    continue;
                }
                // Table and column names are constants from this file, never external data.
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE {table} ADD COLUMN {name} {ddl};"
                )))
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tracks_favorite ON tracks(is_favorite);
            CREATE INDEX IF NOT EXISTS idx_tracks_last_played ON tracks(last_played_at);
            CREATE INDEX IF NOT EXISTS idx_tracks_rating ON tracks(rating);
            PRAGMA user_version = 1;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v2:
    /// - `playback_bookmarks.track_id` gets `ON DELETE CASCADE` (deleting a track with
    ///   a bookmark used to fail with a foreign key error),
    /// - repairs the `tracks.album_artist` column, where an older scanner stored the album title,
    /// - the `bpm` / `musical_key` / `camelot` columns in the chord and transcription analysis caches.
    pub(super) async fn migrate_v2(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;

        sqlx::query(
            r#"
            CREATE TABLE playback_bookmarks_v2 (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                position_ms INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO playback_bookmarks_v2 (track_id, position_ms, updated_at)
                SELECT track_id, position_ms, updated_at FROM playback_bookmarks
                WHERE track_id IN (SELECT id FROM tracks);
            DROP TABLE playback_bookmarks;
            ALTER TABLE playback_bookmarks_v2 RENAME TO playback_bookmarks;
            "#,
        )
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            UPDATE tracks
            SET album_artist = (SELECT a.album_artist FROM albums a WHERE a.id = tracks.album_id)
            WHERE album_id IS NOT NULL
              AND album_artist = (SELECT a.title FROM albums a WHERE a.id = tracks.album_id);
            "#,
        )
        .execute(&mut *tx)
        .await?;

        // Harmonic metadata in the analysis cache (a fixed 120 BPM / "Detected" used to be returned).
        let new_columns = [
            ("track_chords", "bpm", "REAL"),
            ("track_chords", "musical_key", "TEXT"),
            ("track_chords", "camelot", "TEXT"),
            ("track_transcriptions", "bpm", "REAL"),
        ];
        for (table, column, ty) in new_columns {
            let existing: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                "SELECT name FROM pragma_table_info('{table}');"
            )))
            .fetch_all(&mut *tx)
            .await?;
            if !existing.iter().any(|c| c == column) {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE {table} ADD COLUMN {column} {ty};"
                )))
                .execute(&mut *tx)
                .await?;
            }
        }

        sqlx::query("PRAGMA user_version = 2;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v3: silence bounds cache (silence skipping during playback).
    pub(super) async fn migrate_v3(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS track_silence_bounds (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                threshold_db REAL NOT NULL,
                start_ms INTEGER NOT NULL,
                end_ms INTEGER,
                file_modified_time INTEGER NOT NULL,
                analyzed_at INTEGER NOT NULL
            );
            "#,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 3;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Ensures `tracks.added_at` exists, backfills rows at 0 from `modified_time`, and creates its index.
    async fn ensure_tracks_added_at(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    ) -> Result<(), StorageError> {
        let has_column: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('tracks') WHERE name = 'added_at';",
        )
        .fetch_one(&mut **tx)
        .await?;
        if has_column == 0 {
            sqlx::query("ALTER TABLE tracks ADD COLUMN added_at INTEGER NOT NULL DEFAULT 0;")
                .execute(&mut **tx)
                .await?;
        }
        sqlx::query(
            r#"
            UPDATE tracks SET added_at = modified_time WHERE added_at = 0;
            CREATE INDEX IF NOT EXISTS idx_tracks_added_at ON tracks(added_at);
            "#,
        )
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    /// Migration v4: `tracks.added_at` (unix seconds when the track first entered the library).
    ///
    /// Existing rows are backfilled from the file modification time, the best available proxy.
    pub(super) async fn migrate_v4(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_tracks_added_at(&mut tx).await?;
        sqlx::query("PRAGMA user_version = 4;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v5: repairs databases stamped at `user_version = 4` before `tracks.added_at`
    /// existed and prunes orphaned empty albums left behind by failed or deleted track writes.
    pub(super) async fn migrate_v5(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_tracks_added_at(&mut tx).await?;
        sqlx::query(
            r#"
            DELETE FROM albums
            WHERE NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = albums.id);
            PRAGMA user_version = 5;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v6: tracks background cover-fetch attempts with per-album status & cooldowns.
    pub(super) async fn migrate_v6(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS cover_lookup_attempts (
                album_id INTEGER PRIMARY KEY REFERENCES albums(id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                attempted_at INTEGER NOT NULL,
                error_detail TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_cover_lookup_attempts_status
                ON cover_lookup_attempts(status, attempted_at);
            PRAGMA user_version = 6;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v7: adds spectral band data, analyzer version, and file mtime to `track_waveforms`.
    pub(super) async fn migrate_v7(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('track_waveforms');")
                .fetch_all(&mut *tx)
                .await?;
        let new_columns = [
            ("bands_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("analyzer_version", "TEXT NOT NULL DEFAULT ''"),
            ("file_modified_time", "INTEGER NOT NULL DEFAULT 0"),
        ];
        for (column, ddl) in new_columns {
            if !existing.iter().any(|c| c == column) {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE track_waveforms ADD COLUMN {column} {ddl};"
                )))
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query("PRAGMA user_version = 7;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v8: drops redundant indexes (`idx_playlist_tracks_playlist`,
    /// `idx_track_waveforms_track`), creates `idx_playlist_tracks_pos`, and adds
    /// `queue_state.cursor_json` for cursor-only queue saves.
    pub(super) async fn migrate_v8(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing_qs: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('queue_state');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing_qs.iter().any(|c| c == "cursor_json") {
            sqlx::query("ALTER TABLE queue_state ADD COLUMN cursor_json TEXT;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query(
            r#"
            DROP INDEX IF EXISTS idx_playlist_tracks_playlist;
            DROP INDEX IF EXISTS idx_track_waveforms_track;
            CREATE INDEX IF NOT EXISTS idx_playlist_tracks_pos
                ON playlist_tracks(playlist_id, position);
            PRAGMA user_version = 8;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v9: adds `albums.remote_cover_url` so public HTTPS cover URLs resolved for
    /// Discord Rich Presence survive app restarts.
    pub(super) async fn migrate_v9(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing_albums: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('albums');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing_albums.iter().any(|c| c == "remote_cover_url") {
            sqlx::query("ALTER TABLE albums ADD COLUMN remote_cover_url TEXT;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("PRAGMA user_version = 9;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Migration v10: per-play event log (`play_events`), `tracks.genre` and `tracks.tag_version`.
    ///
    /// The `listening_history` rows are copied into `play_events` with `end_reason = 'legacy'`.
    /// The base DDL no longer creates that table (v22 drops it), so databases that never had it
    /// get an empty one here.
    pub(super) async fn migrate_v10(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS listening_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                duration_ms INTEGER NOT NULL,
                played_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS play_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                play_key TEXT NOT NULL UNIQUE,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                started_at INTEGER NOT NULL,
                ended_at INTEGER,
                utc_offset_min INTEGER NOT NULL DEFAULT 0,
                listened_ms INTEGER NOT NULL DEFAULT 0,
                track_duration_ms INTEGER NOT NULL DEFAULT 0,
                end_position_ms INTEGER,
                end_reason TEXT,
                counted INTEGER NOT NULL DEFAULT 0,
                seek_count INTEGER NOT NULL DEFAULT 0,
                pause_count INTEGER NOT NULL DEFAULT 0,
                shuffle INTEGER NOT NULL DEFAULT 0,
                loop_mode TEXT,
                dsp_engine TEXT,
                tempo_ratio REAL,
                pitch_semitones REAL,
                eq_enabled INTEGER NOT NULL DEFAULT 0,
                stems_active INTEGER NOT NULL DEFAULT 0,
                source_kind TEXT,
                source_id TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_play_events_started ON play_events(started_at);
            CREATE INDEX IF NOT EXISTS idx_play_events_track ON play_events(track_id, started_at);
            "#,
        )
        .execute(&mut *tx)
        .await?;

        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('tracks');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing.iter().any(|c| c == "genre") {
            sqlx::query("ALTER TABLE tracks ADD COLUMN genre TEXT;")
                .execute(&mut *tx)
                .await?;
        }
        if !existing.iter().any(|c| c == "tag_version") {
            sqlx::query("ALTER TABLE tracks ADD COLUMN tag_version INTEGER NOT NULL DEFAULT 0;")
                .execute(&mut *tx)
                .await?;
        }

        sqlx::query(COPY_LISTENING_HISTORY_SQL)
            .execute(&mut *tx)
            .await?;

        sqlx::query("PRAGMA user_version = 10;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
