//! Custom playlist covers.

use super::*;

impl Database {
    /// Returns the stored custom cover filename for a playlist, if any.
    pub async fn get_playlist_cover_path(
        &self,
        playlist_id: i64,
    ) -> Result<Option<String>, StorageError> {
        let row: Option<Option<String>> =
            sqlx::query_scalar("SELECT cover_path FROM playlists WHERE id = ?1;")
                .bind(playlist_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.flatten().filter(|s| !s.trim().is_empty()))
    }

    /// Counts how many playlists currently reference `cover_path` (so shared hashed covers stay intact).
    pub async fn count_playlists_using_cover(&self, cover_path: &str) -> Result<i64, StorageError> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM playlists WHERE cover_path = ?1;")
                .bind(cover_path)
                .fetch_one(&self.pool)
                .await?;
        Ok(count)
    }

    /// Sets or clears a playlist's custom cover filename and returns the previous filename, if any.
    pub async fn set_playlist_cover_path(
        &self,
        playlist_id: i64,
        cover_path: Option<&str>,
    ) -> Result<Option<String>, StorageError> {
        let mut tx = self.pool.begin().await?;
        let previous: Option<Option<String>> =
            sqlx::query_scalar("SELECT cover_path FROM playlists WHERE id = ?1;")
                .bind(playlist_id)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(prev) = previous else {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        };
        sqlx::query("UPDATE playlists SET cover_path = ?1, updated_at = ?2 WHERE id = ?3;")
            .bind(cover_path)
            .bind(unix_now_secs())
            .bind(playlist_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(prev.filter(|s| !s.trim().is_empty()))
    }
}
