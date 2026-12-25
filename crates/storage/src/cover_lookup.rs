//! Background album cover lookup queries, split-album sibling context, and cover updates.

use crate::Database;
use crate::models::{AlbumCoverLookupContext, AlbumRecord, StorageError};
use crate::sql_helpers::unix_now_secs;
use std::collections::HashMap;

/// Core eligibility predicate for albums missing artwork.
const BACKGROUND_COVER_BASE_WHERE: &str = r#"
    (a.cover_path IS NULL OR a.cover_path = '')
      AND TRIM(a.title) != ''
      AND LOWER(TRIM(a.title)) != 'unknown album'
      AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = a.id)
"#;

/// Full cooldown-aware eligibility predicate for background cover fetches.
const BACKGROUND_COVER_PENDING_WHERE: &str = r#"
    (a.cover_path IS NULL OR a.cover_path = '')
      AND TRIM(a.title) != ''
      AND LOWER(TRIM(a.title)) != 'unknown album'
      AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = a.id)
      AND (
            c.album_id IS NULL
            OR (c.status = 'error' AND c.attempted_at <= ?2)
            OR (c.status IN ('not_found', 'ambiguous') AND c.attempted_at <= ?1)
          )
"#;

/// Sample titles given for an album.
const SAMPLE_TRACKS: usize = 5;

/// Pairs of an album out of `?1` (a JSON array of ids) and another album that is really the same
/// release: same title (ignoring case and surrounding spaces) with at least one track in the same
/// folder. The scanner creates them when files lack `ALBUMARTIST` and the track artists differ
/// (guest vocalists on an OST). Requiring a shared folder keeps unrelated homonyms ("Greatest
/// Hits" by two artists) apart.
///
/// The folder is the path without its trailing characters that are not a `/` or `\`.
const SPLIT_ALBUM_SIBLINGS: &str = r#"
    SELECT base.id, sib.id
    FROM json_each(?1) wanted
    JOIN albums base ON base.id = wanted.value
    JOIN albums sib ON LOWER(TRIM(sib.title)) = LOWER(TRIM(base.title)) AND sib.id != base.id
    WHERE EXISTS (
        SELECT 1
        FROM tracks st
        JOIN tracks ot ON ot.album_id = base.id
        WHERE st.album_id = sib.id
          AND rtrim(st.path, replace(replace(st.path, '/', ''), '\', ''))
            = rtrim(ot.path, replace(replace(ot.path, '/', ''), '\', ''))
    )
    ORDER BY base.id, sib.id;
"#;

impl Database {
    /// Updates an album's local cover path (and optional release MBID) and clears lookup cooldowns.
    pub async fn update_album_cover(
        &self,
        album_id: i64,
        cover_path: &str,
        release_mbid: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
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
        let mut tx = self.pool.begin().await?;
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
        let mut tx = self.pool.begin().await?;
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
        let mut tx = self.pool.begin().await?;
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

    /// The lookup context of each album, in order. Four queries however many albums there are.
    async fn album_cover_contexts(
        &self,
        albums: Vec<AlbumRecord>,
    ) -> Result<Vec<AlbumCoverLookupContext>, StorageError> {
        let mut album_ids: Vec<i64> = albums.iter().map(|album| album.id).collect();
        let sibling_pairs: Vec<(i64, i64)> = sqlx::query_as(SPLIT_ALBUM_SIBLINGS)
            .bind(serde_json::to_string(&album_ids)?)
            .fetch_all(&self.pool)
            .await?;
        let mut siblings: HashMap<i64, Vec<i64>> = HashMap::new();
        for (album_id, sibling_id) in sibling_pairs {
            siblings.entry(album_id).or_default().push(sibling_id);
            album_ids.push(sibling_id);
        }
        let album_ids = serde_json::to_string(&album_ids)?;

        let first_tracks: Vec<(i64, String, i64)> = sqlx::query_as(
            r#"
            SELECT album_id, title, track_count FROM (
                SELECT album_id, title,
                       COUNT(*) OVER (PARTITION BY album_id) AS track_count,
                       ROW_NUMBER() OVER (
                           PARTITION BY album_id
                           ORDER BY COALESCE(disc_no, 1), COALESCE(track_no, 0), id
                       ) AS number
                FROM tracks WHERE album_id IN (SELECT value FROM json_each(?1))
            )
            WHERE number <= ?2 ORDER BY album_id, number;
            "#,
        )
        .bind(&album_ids)
        .bind(SAMPLE_TRACKS as i64)
        .fetch_all(&self.pool)
        .await?;
        let mut tracks: HashMap<i64, (i64, Vec<String>)> = HashMap::new();
        for (album_id, title, track_count) in first_tracks {
            let (count, titles) = tracks.entry(album_id).or_default();
            *count = track_count;
            titles.push(title);
        }

        let release_mbids: HashMap<i64, String> = sqlx::query_as::<_, (i64, String)>(
            "SELECT id, TRIM(release_mbid) FROM albums
             WHERE id IN (SELECT value FROM json_each(?1)) AND TRIM(release_mbid) != '';",
        )
        .bind(&album_ids)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect();

        Ok(albums
            .into_iter()
            .map(|album| {
                // The album itself first, then its siblings by id.
                let release: Vec<i64> = std::iter::once(album.id)
                    .chain(siblings.remove(&album.id).unwrap_or_default())
                    .collect();
                let parts = || release.iter().filter_map(|id| tracks.get(id));
                AlbumCoverLookupContext {
                    track_count: parts().map(|(count, _)| *count as usize).sum(),
                    sample_tracks: parts()
                        .flat_map(|(_, titles)| titles)
                        .take(SAMPLE_TRACKS)
                        .cloned()
                        .collect(),
                    release_mbid: release.iter().find_map(|id| release_mbids.get(id).cloned()),
                    album,
                }
            })
            .collect())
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
        Ok(self.album_cover_contexts(vec![album]).await?.pop())
    }

    /// Counts albums currently eligible for a background cover lookup.
    pub async fn count_albums_needing_background_cover(
        &self,
        non_error_cutoff_unix: i64,
        error_cutoff_unix: i64,
    ) -> Result<usize, StorageError> {
        let query = format!(
            "SELECT COUNT(*) FROM albums a LEFT JOIN cover_lookup_attempts c ON c.album_id = a.id WHERE {BACKGROUND_COVER_PENDING_WHERE};"
        );
        let count: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(non_error_cutoff_unix)
            .bind(error_cutoff_unix)
            .fetch_one(&self.pool)
            .await?;
        Ok(count.max(0) as usize)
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
        let (join, where_clause) = if include_recent_attempts {
            ("", BACKGROUND_COVER_BASE_WHERE)
        } else {
            (
                "LEFT JOIN cover_lookup_attempts c ON c.album_id = a.id",
                BACKGROUND_COVER_PENDING_WHERE,
            )
        };
        let sql = format!(
            "SELECT a.id FROM albums a {join} WHERE {where_clause} ORDER BY (a.release_mbid IS NOT NULL AND a.release_mbid != '') DESC, a.id DESC;"
        );
        let mut query = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql));
        if !include_recent_attempts {
            query = query.bind(non_error_cutoff_unix).bind(error_cutoff_unix);
        }
        Ok(query.fetch_all(&self.pool).await?)
    }

    /// Lists albums lacking a cover whose background lookup cooldown has elapsed, prioritizing
    /// albums with a `release_mbid` tag and newest additions.
    pub async fn list_albums_needing_background_cover(
        &self,
        non_error_cutoff_unix: i64,
        error_cutoff_unix: i64,
        limit: i64,
    ) -> Result<Vec<AlbumCoverLookupContext>, StorageError> {
        let query = format!(
            r#"
            SELECT a.*
            FROM albums a
            LEFT JOIN cover_lookup_attempts c ON c.album_id = a.id
            WHERE {BACKGROUND_COVER_PENDING_WHERE}
            ORDER BY (a.release_mbid IS NOT NULL AND a.release_mbid != '') DESC, a.id DESC
            LIMIT ?3;
            "#
        );
        let albums = sqlx::query_as::<_, AlbumRecord>(sqlx::AssertSqlSafe(query))
            .bind(non_error_cutoff_unix)
            .bind(error_cutoff_unix)
            .bind(limit.max(1))
            .fetch_all(&self.pool)
            .await?;

        self.album_cover_contexts(albums).await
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
