//! Migration v11: library refresh support (path aliases, artist credits, audio MD5).

use crate::{Database, StorageError};

impl Database {
    /// Migration v11:
    /// - `tracks.album_artist_tag` (raw `ALBUMARTIST`, NULL when absent), `tracks.is_compilation`
    ///   and `tracks.audio_md5` (FLAC STREAMINFO MD5) for album grouping and duplicate merging;
    /// - `track_path_aliases`: paths of merged duplicate copies that resolve to the kept track;
    /// - `artists.match_key` (spelling-insensitive identity) and `track_artists` (per-track
    ///   primary / featured / voice credits).
    pub(crate) async fn migrate_v11(&self) -> Result<(), StorageError> {
        const TRACK_COLUMNS: &[(&str, &str)] = &[
            ("album_artist_tag", "TEXT"),
            ("is_compilation", "INTEGER NOT NULL DEFAULT 0"),
            ("audio_md5", "TEXT"),
        ];
        const ARTIST_COLUMNS: &[(&str, &str)] = &[("match_key", "TEXT")];

        let mut tx = self.pool.begin().await?;
        for (table, columns) in [("tracks", TRACK_COLUMNS), ("artists", ARTIST_COLUMNS)] {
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
            CREATE TABLE IF NOT EXISTS track_path_aliases (
                path TEXT PRIMARY KEY,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                merged_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_track_path_aliases_track ON track_path_aliases(track_id);

            CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_match_key
                ON artists(match_key) WHERE match_key IS NOT NULL;

            CREATE TABLE IF NOT EXISTS track_artists (
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
                role TEXT NOT NULL CHECK (role IN ('primary', 'featured', 'voice')),
                position INTEGER NOT NULL,
                PRIMARY KEY (track_id, artist_id, role)
            );
            CREATE INDEX IF NOT EXISTS idx_track_artists_artist ON track_artists(artist_id, role);
            CREATE INDEX IF NOT EXISTS idx_tracks_audio_md5 ON tracks(audio_md5)
                WHERE audio_md5 IS NOT NULL;

            PRAGMA user_version = 11;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
