//! Cached song credits and the library tags they are matched against.

use crate::{Database, StorageError};
use domain::credits::{LibrarySong, SongCredits};

impl Database {
    /// The cached credits of a track and when they were fetched (Unix seconds). A cache made
    /// from other tags than `title` and `artist` is a miss.
    pub async fn track_credits(
        &self,
        track_id: i64,
        title: &str,
        artist: &str,
    ) -> Result<Option<(SongCredits, i64)>, StorageError> {
        let row: Option<(String, i64)> = sqlx::query_as(
            "SELECT credits_json, fetched_at FROM track_credits
             WHERE track_id = ?1 AND title = ?2 AND artist = ?3;",
        )
        .bind(track_id)
        .bind(title)
        .bind(artist)
        .fetch_optional(&self.pool)
        .await?;
        // A row this version cannot read is a miss too.
        Ok(row.and_then(|(json, at)| serde_json::from_str(&json).ok().map(|c| (c, at))))
    }

    pub async fn save_track_credits(
        &self,
        track_id: i64,
        title: &str,
        artist: &str,
        credits: &SongCredits,
        fetched_at: i64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "INSERT OR REPLACE INTO track_credits (track_id, title, artist, credits_json, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5);",
        )
        .bind(track_id)
        .bind(title)
        .bind(artist)
        .bind(serde_json::to_string(credits)?)
        .bind(fetched_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The names every library track carries, for linking credits to it.
    pub async fn library_songs(&self) -> Result<Vec<LibrarySong>, StorageError> {
        type Row = (i64, String, String, Option<String>, Option<String>);
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT id, title, artist, album_artist, composer FROM tracks ORDER BY id;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, title, artist, album_artist, composer)| LibrarySong {
                id,
                title,
                artist,
                album_artist,
                composer,
            })
            .collect())
    }
}
