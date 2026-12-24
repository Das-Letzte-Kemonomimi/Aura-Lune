//! Migration v23: indexes the library queries can really use, and the `tracks_fts` search index.

use crate::{Database, StorageError};
use sqlx::SqliteConnection;

/// The text a track is found by. Album title and artist come from its album.
const FTS_COLUMNS: &str = "title, artist, album_artist, album_title, composer, path, format";
const FTS_ROWS: &str = "SELECT t.id, t.title, t.artist, COALESCE(t.album_artist, a.album_artist, ''), \
     COALESCE(a.title, ''), COALESCE(t.composer, ''), t.path, t.format \
     FROM tracks t LEFT JOIN albums a ON a.id = t.album_id";

/// Creates the search index and the triggers that keep it up to date, in place of the present ones,
/// and fills it from `tracks`. The table stores only the index, not a second copy of the text, so
/// SQLite cannot rebuild it by itself.
pub(crate) async fn create_search_index(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        r#"
        DROP TABLE IF EXISTS tracks_fts;
        CREATE VIRTUAL TABLE tracks_fts USING fts5(
            {FTS_COLUMNS}, content = '', contentless_delete = 1, tokenize = 'trigram'
        );
        INSERT INTO tracks_fts (rowid, {FTS_COLUMNS}) {FTS_ROWS};

        DROP TRIGGER IF EXISTS tracks_fts_insert;
        CREATE TRIGGER tracks_fts_insert AFTER INSERT ON tracks BEGIN
            INSERT INTO tracks_fts (rowid, {FTS_COLUMNS}) {FTS_ROWS} WHERE t.id = new.id;
        END;

        DROP TRIGGER IF EXISTS tracks_fts_delete;
        CREATE TRIGGER tracks_fts_delete AFTER DELETE ON tracks BEGIN
            DELETE FROM tracks_fts WHERE rowid = old.id;
        END;

        DROP TRIGGER IF EXISTS tracks_fts_update;
        CREATE TRIGGER tracks_fts_update
        AFTER UPDATE OF title, artist, album_artist, album_id, composer, path, format ON tracks
        WHEN old.title IS NOT new.title OR old.artist IS NOT new.artist
            OR old.album_artist IS NOT new.album_artist OR old.album_id IS NOT new.album_id
            OR old.composer IS NOT new.composer OR old.path IS NOT new.path
            OR old.format IS NOT new.format
        BEGIN
            DELETE FROM tracks_fts WHERE rowid = old.id;
            INSERT INTO tracks_fts (rowid, {FTS_COLUMNS}) {FTS_ROWS} WHERE t.id = new.id;
        END;

        DROP TRIGGER IF EXISTS tracks_fts_album_update;
        CREATE TRIGGER tracks_fts_album_update
        AFTER UPDATE OF title, album_artist ON albums
        WHEN old.title IS NOT new.title OR old.album_artist IS NOT new.album_artist
        BEGIN
            DELETE FROM tracks_fts WHERE rowid IN (SELECT id FROM tracks WHERE album_id = new.id);
            INSERT INTO tracks_fts (rowid, {FTS_COLUMNS}) {FTS_ROWS} WHERE t.album_id = new.id;
        END;
        "#
    )))
    .execute(conn)
    .await?;
    Ok(())
}

impl Database {
    /// Migration v23:
    /// - v20 created descending indexes under names v1 and v4 had already taken, so it kept the
    ///   old ones. Drops those and the duplicates, and creates the intended indexes;
    /// - adds a full-text index of 3-letter pieces, which finds text anywhere inside a word.
    ///   Triggers keep it in step with `tracks` and `albums`.
    pub(crate) async fn migrate_v23(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            DROP INDEX IF EXISTS idx_tracks_favorite;
            DROP INDEX IF EXISTS idx_tracks_last_played;
            DROP INDEX IF EXISTS idx_tracks_added_at;
            DROP INDEX IF EXISTS idx_tracks_rating;
            DROP INDEX IF EXISTS idx_tracks_format;
            DROP INDEX IF EXISTS idx_tracks_artist_nocase;

            CREATE INDEX idx_tracks_last_played ON tracks(last_played_at DESC);
            CREATE INDEX idx_tracks_added_at ON tracks(added_at DESC);
            CREATE INDEX idx_tracks_rating ON tracks(rating DESC);
            CREATE INDEX idx_tracks_format ON tracks(format COLLATE NOCASE);
            CREATE INDEX idx_tracks_artist_nocase
                ON tracks(artist COLLATE NOCASE, album_id, track_no, title COLLATE NOCASE, id);
            -- Holds everything the library totals add up, so they never read the tracks themselves.
            CREATE INDEX IF NOT EXISTS idx_tracks_totals ON tracks(duration_ms, file_size);
            CREATE INDEX IF NOT EXISTS idx_tracks_path_lower ON tracks(LOWER(path));
            CREATE INDEX IF NOT EXISTS idx_albums_title_norm ON albums(LOWER(TRIM(title)));
            CREATE INDEX IF NOT EXISTS idx_track_embeddings_model
                ON track_embeddings(model) WHERE embedding IS NOT NULL;
            "#,
        )
        .execute(&mut *tx)
        .await?;

        create_search_index(&mut tx).await?;
        sqlx::query("PRAGMA user_version = 23;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
