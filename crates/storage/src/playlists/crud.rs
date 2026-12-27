//! Creating, listing, changing and deleting playlists.

use super::*;
use crate::sql_helpers::{ARTIST_NAME, PRIMARY_ARTIST_JOIN, own_cover_sql};
use domain::playlist::TrackCoverRef;

/// Covers and artists shown on a playlist card.
const PREVIEW_COVERS: i64 = 4;

/// Songs without an album offered for a card. Some may have no artwork, which only loading it
/// tells, so there are more than the card shows.
const PREVIEW_OWN_COVERS: i64 = 12;

const PREVIEW_ARTISTS: usize = 3;

#[derive(sqlx::FromRow)]
struct PreviewCover {
    playlist_id: i64,
    album_id: i64,
    cover: String,
    /// The song, when it shows its own cover.
    own_cover_of: Option<i64>,
    modified_time: i64,
    file_size: i64,
}

impl Database {
    /// Creates a new playlist and returns its ID.
    pub async fn create_playlist(&self, name: &str) -> Result<i64, StorageError> {
        self.create_playlist_with_details(name, "", false).await
    }

    /// Creates a new playlist with optional description and pin state and returns its ID.
    pub async fn create_playlist_with_details(
        &self,
        name: &str,
        description: &str,
        pinned: bool,
    ) -> Result<i64, StorageError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }
        let now = unix_now_secs();
        let clean_desc = description.trim();

        let rec = sqlx::query(
            r#"
            INSERT INTO playlists (name, description, created_at, updated_at, pinned)
            VALUES (?1, ?2, ?3, ?3, ?4)
            RETURNING id;
            "#,
        )
        .bind(trimmed)
        .bind(clean_desc)
        .bind(now)
        .bind(if pinned { 1_i64 } else { 0_i64 })
        .fetch_one(&self.pool)
        .await?;

        Ok(rec.get::<i64, _>("id"))
    }

    /// Updates a playlist's name, description, and pinned flag.
    pub async fn update_playlist_details(
        &self,
        playlist_id: i64,
        name: &str,
        description: &str,
        pinned: bool,
    ) -> Result<(), StorageError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }
        let clean_desc = description.trim();
        let now = unix_now_secs();

        let duplicate: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM playlists WHERE name = ?1 AND id != ?2;")
                .bind(trimmed)
                .bind(playlist_id)
                .fetch_one(&self.pool)
                .await?;
        if duplicate > 0 {
            return Err(domain::DomainError::Validation(format!(
                "A playlist named '{trimmed}' already exists"
            ))
            .into());
        }

        let res = sqlx::query(
            r#"
            UPDATE playlists
            SET name = ?1, description = ?2, pinned = ?3, updated_at = ?4
            WHERE id = ?5;
            "#,
        )
        .bind(trimmed)
        .bind(clean_desc)
        .bind(if pinned { 1_i64 } else { 0_i64 })
        .bind(now)
        .bind(playlist_id)
        .execute(&self.pool)
        .await?;

        if res.rows_affected() == 0 {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        }
        Ok(())
    }

    /// Updates a playlist's pinned state.
    pub async fn set_playlist_pinned(
        &self,
        playlist_id: i64,
        pinned: bool,
    ) -> Result<(), StorageError> {
        let res = sqlx::query("UPDATE playlists SET pinned = ?1, updated_at = ?2 WHERE id = ?3;")
            .bind(if pinned { 1_i64 } else { 0_i64 })
            .bind(unix_now_secs())
            .bind(playlist_id)
            .execute(&self.pool)
            .await?;

        if res.rows_affected() == 0 {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        }
        Ok(())
    }

    /// Deletes a playlist with all its track entries.
    pub async fn delete_playlist(&self, playlist_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM playlists WHERE id = ?1;")
            .bind(playlist_id)
            .execute(&self.pool)
            .await?;

        Ok(())
    }

    /// The name of a playlist, or `None` when there is no such playlist.
    pub async fn get_playlist_name(
        &self,
        playlist_id: i64,
    ) -> Result<Option<String>, StorageError> {
        let name = sqlx::query_scalar("SELECT name FROM playlists WHERE id = ?1;")
            .bind(playlist_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(name)
    }

    /// Returns every playlist with track stats, deduplicated cover art refs, and artist previews.
    ///
    /// Three queries however many playlists there are; SQLite picks the previews, so the tracks
    /// themselves are never loaded. Cover paths in `cover_urls` and
    /// `custom_cover_url` are raw storage values; the IPC layer maps them to `auralune-media://` URLs.
    pub async fn list_playlists(&self) -> Result<Vec<domain::Playlist>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                p.id,
                p.name,
                p.description,
                p.created_at,
                p.updated_at,
                p.cover_path,
                p.pinned,
                COUNT(pt.track_id) as track_count,
                COALESCE(SUM(t.duration_ms), 0) as total_duration_ms,
                MAX(
                    CASE
                        WHEN COALESCE(t.bit_depth, 0) >= 24 OR COALESCE(t.sample_rate, 0) > 48000
                        THEN 1
                        ELSE 0
                    END
                ) as has_hi_res
            FROM playlists p
            LEFT JOIN playlist_tracks pt ON p.id = pt.playlist_id
            LEFT JOIN tracks t ON t.id = pt.track_id
            GROUP BY p.id
            ORDER BY p.pinned DESC, p.updated_at DESC, p.name ASC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        // The first covers of each playlist; albums that share a cover count once. Songs that
        // show their own cover count one by one, unless they have the same picture.
        let own_cover = own_cover_sql();
        let covers: Vec<PreviewCover> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            r#"
            WITH songs AS (
                SELECT pt.playlist_id, pt.position, t.album_id, t.cover_hash, t.modified_time, t.file_size,
                       COALESCE(TRIM(a.cover_path), '') AS cover,
                       CASE WHEN {own_cover} THEN t.id END AS own_cover_of
                FROM playlist_tracks pt
                JOIN tracks t ON t.id = pt.track_id
                JOIN albums a ON a.id = t.album_id
            ), firsts AS (
                -- With one MIN() SQLite takes the other columns from that same row.
                SELECT *, MIN(position) AS first
                FROM songs
                WHERE cover != '' OR own_cover_of IS NOT NULL
                GROUP BY playlist_id, own_cover_of IS NULL,
                         CASE WHEN own_cover_of IS NULL THEN cover ELSE COALESCE(cover_hash, own_cover_of) END
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (
                    PARTITION BY playlist_id, own_cover_of IS NULL ORDER BY first
                ) AS rank
                FROM firsts
            )
            SELECT playlist_id, album_id, cover, own_cover_of, modified_time, file_size
            FROM ranked
            WHERE rank <= CASE WHEN own_cover_of IS NULL THEN ?1 ELSE ?2 END
            ORDER BY playlist_id, first;
            "#
        )))
        .bind(PREVIEW_COVERS)
        .bind(PREVIEW_OWN_COVERS)
        .fetch_all(&self.pool)
        .await?;
        let artists: Vec<(i64, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            r#"
            WITH firsts AS (
                -- With one MIN() SQLite takes artist and credit from that same row.
                SELECT pt.playlist_id, {ARTIST_NAME} AS artist, ta.position AS credit,
                       MIN(pt.position) AS first
                FROM playlist_tracks pt
                JOIN tracks t ON t.id = pt.track_id
                {PRIMARY_ARTIST_JOIN}
                WHERE {ARTIST_NAME} != ''
                GROUP BY pt.playlist_id, LOWER({ARTIST_NAME})
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY playlist_id ORDER BY first, credit) AS rank
                FROM firsts
            )
            SELECT playlist_id, artist FROM ranked
            WHERE rank <= ?1 ORDER BY playlist_id, rank;
            "#
        )))
        // Some to spare: SQLite does not see that "Żółć" and "żółć" are one artist.
        .bind(PREVIEW_ARTISTS as i64 * 3)
        .fetch_all(&self.pool)
        .await?;

        #[derive(Default)]
        struct Preview {
            cover_urls: Vec<String>,
            cover_album_ids: Vec<i64>,
            cover_tracks: Vec<Option<TrackCoverRef>>,
            artists: Vec<String>,
        }
        let mut previews: HashMap<i64, Preview> = HashMap::with_capacity(rows.len());
        for cover in covers {
            let preview = previews.entry(cover.playlist_id).or_default();
            preview.cover_album_ids.push(cover.album_id);
            preview.cover_urls.push(cover.cover);
            preview
                .cover_tracks
                .push(cover.own_cover_of.map(|track_id| TrackCoverRef {
                    track_id,
                    modified_time: cover.modified_time,
                    file_size: cover.file_size,
                }));
        }
        for (playlist_id, artist) in artists {
            let shown = &mut previews.entry(playlist_id).or_default().artists;
            let is_new = |name: &String| name.to_lowercase() != artist.to_lowercase();
            if shown.len() < PREVIEW_ARTISTS && shown.iter().all(is_new) {
                shown.push(artist);
            }
        }

        let playlists = rows
            .into_iter()
            .map(|r| {
                let id: i64 = r.get("id");
                let created_at: i64 = r.get("created_at");
                let raw_updated_at: i64 = r.get("updated_at");
                let updated_at = if raw_updated_at > 0 {
                    raw_updated_at
                } else {
                    created_at
                };
                let custom_cover_url: Option<String> = r
                    .get::<Option<String>, _>("cover_path")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let preview = previews.remove(&id).unwrap_or_default();

                domain::Playlist {
                    id,
                    name: r.get("name"),
                    created_at,
                    track_count: r.get::<i64, _>("track_count") as usize,
                    description: r.get("description"),
                    updated_at,
                    pinned: r.get::<i64, _>("pinned") != 0,
                    total_duration_ms: r.get("total_duration_ms"),
                    cover_urls: preview.cover_urls,
                    cover_album_ids: preview.cover_album_ids,
                    cover_tracks: preview.cover_tracks,
                    custom_cover_url,
                    preview_artists: preview.artists,
                    has_hi_res: r.get::<i64, _>("has_hi_res") != 0,
                }
            })
            .collect();

        Ok(playlists)
    }

    /// Clones a playlist's description, custom cover, and ordered tracks under `new_name`.
    pub async fn duplicate_playlist(
        &self,
        playlist_id: i64,
        new_name: &str,
    ) -> Result<i64, StorageError> {
        let trimmed = new_name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }

        let mut tx = self.pool.begin().await?;
        let source = sqlx::query("SELECT description, cover_path FROM playlists WHERE id = ?1;")
            .bind(playlist_id)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(row) = source else {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        };
        let description: String = row.get("description");
        let cover_path: Option<String> = row.get("cover_path");

        let track_ids: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;

        let now = unix_now_secs();
        let new_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO playlists (name, description, created_at, updated_at, cover_path, pinned)
            VALUES (?1, ?2, ?3, ?3, ?4, 0)
            RETURNING id;
            "#,
        )
        .bind(trimmed)
        .bind(description)
        .bind(now)
        .bind(cover_path)
        .fetch_one(&mut *tx)
        .await?;

        append_playlist_entries(&mut tx, new_id, &track_ids, 0).await?;
        tx.commit().await?;
        Ok(new_id)
    }
}
