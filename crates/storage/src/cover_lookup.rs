//! Background album cover lookup queries, split-album sibling context, and cover updates.

use crate::Database;
use crate::models::{AlbumCoverLookupContext, StorageError};
use crate::sql_helpers::unix_now_secs;

/// Sample titles given for an album.
const SAMPLE_TRACKS: i64 = 5;

/// The other albums that are really the same release as album `?1`: same title (ignoring case and
/// surrounding spaces) with at least one track in the same folder. The scanner creates them when
/// files lack `ALBUMARTIST` and the track artists differ (guest vocalists on an OST). Requiring a
/// shared folder keeps unrelated homonyms ("Greatest Hits" by two artists) apart.
///
/// The folder is the path without its trailing characters that are not a `/` or `\`.
const SPLIT_ALBUM_SIBLINGS: &str = r#"
    SELECT sib.id
    FROM albums base
    JOIN albums sib ON LOWER(TRIM(sib.title)) = LOWER(TRIM(base.title)) AND sib.id != base.id
    WHERE base.id = ?1 AND EXISTS (
        SELECT 1
        FROM tracks st
        JOIN tracks ot ON ot.album_id = base.id
        WHERE st.album_id = sib.id
          AND rtrim(st.path, replace(replace(st.path, '/', ''), '\', ''))
            = rtrim(ot.path, replace(replace(ot.path, '/', ''), '\', ''))
    )
    ORDER BY sib.id;
"#;

impl Database {
    /// Updates an album's local cover path (and optional release MBID) and clears lookup cooldowns.
    pub async fn update_album_cover(
        &self,
        album_id: i64,
        cover_path: &str,
        release_mbid: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut tx = self.begin_write().await?;
        sqlx::query(
            r#"
            UPDATE albums
            SET cover_path = ?1,
                release_mbid = COALESCE(?2, release_mbid)
            WHERE id = ?3;
            "#,
        )
        .bind(cover_path)
        .bind(release_mbid)
        .bind(album_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM cover_lookup_attempts WHERE album_id = ?1;")
            .bind(album_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;

        Ok(())
    }

    /// [`Self::update_album_cover`] for many albums in one transaction, without release ids.
    /// An album may be listed only once.
    pub async fn update_album_covers(&self, covers: &[(i64, String)]) -> Result<(), StorageError> {
        if covers.is_empty() {
            return Ok(());
        }
        let covers = serde_json::to_string(covers)?;
        let mut tx = self.begin_write().await?;
        sqlx::query(
            r#"
            WITH found AS (
                SELECT json_extract(value, '$[0]') AS album_id,
                       json_extract(value, '$[1]') AS cover_path
                FROM json_each(?1)
            )
            UPDATE albums SET cover_path = found.cover_path FROM found
            WHERE albums.id = found.album_id;
            "#,
        )
        .bind(&covers)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "DELETE FROM cover_lookup_attempts
             WHERE album_id IN (SELECT json_extract(value, '$[0]') FROM json_each(?1));",
        )
        .bind(&covers)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Persists or clears the public HTTPS cover URL associated with an album (used by Discord RPC).
    pub async fn set_album_remote_cover_url(
        &self,
        album_id: i64,
        remote_url: Option<&str>,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE albums SET remote_cover_url = ?1 WHERE id = ?2;")
            .bind(remote_url)
            .bind(album_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Saves a cover address found by a search, only while the album has none: a cover chosen
    /// while the search was running stays. Returns whether it was saved.
    pub async fn fill_album_remote_cover_url(
        &self,
        album_id: i64,
        remote_url: &str,
    ) -> Result<bool, StorageError> {
        let result = sqlx::query(
            "UPDATE albums SET remote_cover_url = ?1
             WHERE id = ?2 AND COALESCE(remote_cover_url, '') = '';",
        )
        .bind(remote_url)
        .bind(album_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    /// The saved outcome of a Discord cover lookup that has not expired: `Some(None)` when
    /// nothing was found.
    pub async fn discord_cover_lookup(
        &self,
        cache_key: &str,
    ) -> Result<Option<Option<String>>, StorageError> {
        Ok(sqlx::query_scalar(
            "SELECT url FROM discord_cover_lookups WHERE cache_key = ?1 AND expires_at > ?2;",
        )
        .bind(cache_key)
        .bind(unix_now_secs())
        .fetch_optional(&self.pool)
        .await?)
    }

    /// Saves what a Discord cover lookup found (`None`: nothing) for `ttl_secs`, and drops
    /// expired rows. Exact matches live in `albums.remote_cover_url` instead.
    pub async fn save_discord_cover_lookup(
        &self,
        cache_key: &str,
        album_id: Option<i64>,
        url: Option<&str>,
        ttl_secs: i64,
    ) -> Result<(), StorageError> {
        let now = unix_now_secs();
        let mut tx = self.begin_write().await?;
        sqlx::query("DELETE FROM discord_cover_lookups WHERE expires_at <= ?1;")
            .bind(now)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT OR REPLACE INTO discord_cover_lookups (cache_key, album_id, url, expires_at)
             VALUES (?1, ?2, ?3, ?4);",
        )
        .bind(cache_key)
        .bind(album_id)
        .bind(url)
        .bind(now.saturating_add(ttl_secs))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Forgets every saved lookup of an album, under whichever artist it was made.
    pub async fn delete_discord_cover_lookups(&self, album_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM discord_cover_lookups WHERE album_id = ?1;")
            .bind(album_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Sets an album cover only if `albums.cover_path` is still NULL or empty (prevents overwriting
    /// user-applied or locally scanned covers from a slower background task). Returns whether updated.
    pub async fn update_album_cover_if_missing(
        &self,
        album_id: i64,
        cover_path: &str,
        release_mbid: Option<&str>,
    ) -> Result<bool, StorageError> {
        let mut tx = self.begin_write().await?;
        let res = sqlx::query(
            r#"
            UPDATE albums
            SET cover_path = ?1,
                release_mbid = COALESCE(NULLIF(albums.release_mbid, ''), ?2)
            WHERE id = ?3
              AND (cover_path IS NULL OR cover_path = '');
            "#,
        )
        .bind(cover_path)
        .bind(release_mbid)
        .bind(album_id)
        .execute(&mut *tx)
        .await?;
        let updated = res.rows_affected() > 0;
        if updated {
            sqlx::query("DELETE FROM cover_lookup_attempts WHERE album_id = ?1;")
                .bind(album_id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(updated)
    }

    /// Returns album details plus track count and up to 5 sample track titles for online
    /// disambiguation and tracklist verification. Split siblings are folded in so an album
    /// holding a subset of tracks is looked up as the whole release.
    pub async fn get_album_cover_context(
        &self,
        album_id: i64,
    ) -> Result<Option<AlbumCoverLookupContext>, StorageError> {
        let Some(album) = self.get_album_by_id(album_id).await? else {
            return Ok(None);
        };
        let siblings: Vec<i64> = sqlx::query_scalar(SPLIT_ALBUM_SIBLINGS)
            .bind(album_id)
            .fetch_all(&self.pool)
            .await?;
        // The album itself first, then its siblings by id.
        let release = serde_json::to_string(&[&[album_id], &siblings[..]].concat())?;

        let first_tracks: Vec<(String, i64)> = sqlx::query_as(
            r#"
            SELECT t.title, COUNT(*) OVER ()
            FROM json_each(?1) part JOIN tracks t ON t.album_id = part.value
            ORDER BY part.key, COALESCE(t.disc_no, 1), COALESCE(t.track_no, 0), t.id
            LIMIT ?2;
            "#,
        )
        .bind(&release)
        .bind(SAMPLE_TRACKS)
        .fetch_all(&self.pool)
        .await?;
        let release_mbid = sqlx::query_scalar(
            "SELECT TRIM(a.release_mbid) FROM json_each(?1) part JOIN albums a ON a.id = part.value
             WHERE TRIM(a.release_mbid) != '' ORDER BY part.key LIMIT 1;",
        )
        .bind(&release)
        .fetch_optional(&self.pool)
        .await?;
        Ok(Some(AlbumCoverLookupContext {
            album,
            track_count: first_tracks.first().map_or(0, |(_, count)| *count as usize),
            sample_tracks: first_tracks.into_iter().map(|(title, _)| title).collect(),
            release_mbid,
        }))
    }

    /// Lists IDs of all albums needing a cover lookup in priority order (`release_mbid` first, then
    /// newest). When `include_recent_attempts` is `true`, previous miss/error cooldowns are ignored
    /// so a manual user-triggered sync retries every album currently lacking artwork.
    pub async fn list_album_ids_needing_background_cover(
        &self,
        include_recent_attempts: bool,
        non_error_cutoff_unix: i64,
        error_cutoff_unix: i64,
    ) -> Result<Vec<i64>, StorageError> {
        Ok(sqlx::query_scalar(
            r#"
            SELECT a.id FROM albums a
            LEFT JOIN cover_lookup_attempts c ON c.album_id = a.id
            WHERE COALESCE(a.cover_path, '') = ''
              AND LOWER(TRIM(a.title)) NOT IN ('', 'unknown album')
              AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = a.id)
              AND (
                    ?1
                    OR c.album_id IS NULL
                    OR (c.status IN ('not_found', 'ambiguous') AND c.attempted_at <= ?2)
                    OR (c.status = 'error' AND c.attempted_at <= ?3)
                  )
            ORDER BY COALESCE(a.release_mbid, '') != '' DESC, a.id DESC;
            "#,
        )
        .bind(include_recent_attempts)
        .bind(non_error_cutoff_unix)
        .bind(error_cutoff_unix)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Records the outcome of a background cover-fetch attempt so misses respect a cooldown.
    pub async fn record_cover_lookup_attempt(
        &self,
        album_id: i64,
        status: &str,
        attempted_at: i64,
        error_detail: Option<&str>,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO cover_lookup_attempts (album_id, status, attempted_at, error_detail)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(album_id) DO UPDATE SET
                status = excluded.status,
                attempted_at = excluded.attempted_at,
                error_detail = excluded.error_detail;
            "#,
        )
        .bind(album_id)
        .bind(status)
        .bind(attempted_at)
        .bind(error_detail)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}
