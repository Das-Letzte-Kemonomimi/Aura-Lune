//! Storing what a scan found: artists, albums and tracks.

use crate::{Database, RefreshedTags, ScannedTrack, StorageError, TrackRecord};
use sqlx::Row;
use std::collections::{HashMap, HashSet};

impl Database {
    async fn ensure_artist_conn(
        conn: &mut sqlx::SqliteConnection,
        name: &str,
    ) -> Result<(), StorageError> {
        sqlx::query("INSERT INTO artists (name) VALUES (?1) ON CONFLICT(name) DO NOTHING;")
            .bind(name)
            .execute(conn)
            .await?;
        Ok(())
    }

    async fn upsert_artist_conn(
        conn: &mut sqlx::SqliteConnection,
        name: &str,
    ) -> Result<i64, StorageError> {
        Self::ensure_artist_conn(conn, name).await?;
        let id: i64 = sqlx::query_scalar("SELECT id FROM artists WHERE name = ?1 LIMIT 1;")
            .bind(name)
            .fetch_one(conn)
            .await?;
        Ok(id)
    }

    pub(super) async fn upsert_album_conn(
        conn: &mut sqlx::SqliteConnection,
        title: &str,
        album_artist: &str,
        year: Option<i64>,
        cover_path: Option<&str>,
        release_mbid: Option<&str>,
    ) -> Result<i64, StorageError> {
        let rec = sqlx::query(
            r#"
            INSERT INTO albums (title, album_artist, year, cover_path, release_mbid)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(title, album_artist) DO UPDATE SET
                year = COALESCE(excluded.year, albums.year),
                cover_path = COALESCE(NULLIF(albums.cover_path, ''), excluded.cover_path),
                release_mbid = COALESCE(NULLIF(albums.release_mbid, ''), excluded.release_mbid)
            RETURNING id;
            "#,
        )
        .bind(title)
        .bind(album_artist)
        .bind(year)
        .bind(cover_path)
        .bind(release_mbid)
        .fetch_one(conn)
        .await?;

        Ok(rec.get::<i64, _>("id"))
    }

    async fn upsert_track_conn(
        conn: &mut sqlx::SqliteConnection,
        track: &TrackRecord,
        album_id_override: Option<i64>,
    ) -> Result<i64, StorageError> {
        let album_id = album_id_override.or(track.album_id);
        let rec = sqlx::query(
            r#"
            INSERT INTO tracks (
                path, title, artist, album_artist, album_id, disc_no, track_no,
                duration_ms, format, sample_rate, channels, bit_depth, file_size, modified_time,
                bpm, initial_key, replaygain_track_gain, replaygain_track_peak, added_at,
                genre, tag_version, album_artist_tag, is_compilation, audio_md5, year, composer
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
                CAST(strftime('%s', 'now') AS INTEGER), ?19, ?20, ?21, ?22, ?23, ?24, ?25)
            ON CONFLICT(path) DO UPDATE SET
                title = excluded.title,
                artist = excluded.artist,
                album_artist = excluded.album_artist,
                album_id = excluded.album_id,
                disc_no = excluded.disc_no,
                track_no = excluded.track_no,
                duration_ms = excluded.duration_ms,
                format = excluded.format,
                sample_rate = excluded.sample_rate,
                channels = excluded.channels,
                bit_depth = excluded.bit_depth,
                file_size = excluded.file_size,
                modified_time = excluded.modified_time,
                bpm = COALESCE(excluded.bpm, tracks.bpm),
                initial_key = COALESCE(excluded.initial_key, tracks.initial_key),
                replaygain_track_gain = COALESCE(excluded.replaygain_track_gain, tracks.replaygain_track_gain),
                replaygain_track_peak = COALESCE(excluded.replaygain_track_peak, tracks.replaygain_track_peak),
                genre = CASE WHEN excluded.tag_version > 0 THEN excluded.genre ELSE tracks.genre END,
                tag_version = MAX(tracks.tag_version, excluded.tag_version),
                album_artist_tag = excluded.album_artist_tag,
                is_compilation = excluded.is_compilation,
                -- Keep a known MD5 only while the file is unchanged and the new read has none.
                audio_md5 = CASE
                    WHEN excluded.audio_md5 IS NULL
                         AND tracks.file_size = excluded.file_size
                         AND tracks.modified_time = excluded.modified_time
                    THEN tracks.audio_md5
                    ELSE excluded.audio_md5
                END,
                year = CASE WHEN excluded.tag_version > 0 THEN excluded.year ELSE COALESCE(excluded.year, tracks.year) END,
                composer = CASE WHEN excluded.tag_version > 0 THEN excluded.composer ELSE COALESCE(excluded.composer, tracks.composer) END
            RETURNING id;
            "#,
        )
        .bind(&track.path)
        .bind(&track.title)
        .bind(&track.artist)
        .bind(&track.album_artist)
        .bind(album_id)
        .bind(track.disc_no)
        .bind(track.track_no)
        .bind(track.duration_ms)
        .bind(&track.format)
        .bind(track.sample_rate)
        .bind(track.channels)
        .bind(track.bit_depth)
        .bind(track.file_size)
        .bind(track.modified_time)
        .bind(track.bpm)
        .bind(&track.initial_key)
        .bind(track.replaygain_track_gain)
        .bind(track.replaygain_track_peak)
        .bind(&track.genre)
        .bind(track.tag_version.unwrap_or(0))
        .bind(&track.album_artist_tag)
        .bind(track.is_compilation.unwrap_or(false))
        .bind(&track.audio_md5)
        .bind(track.year)
        .bind(&track.composer)
        .fetch_one(conn)
        .await?;

        Ok(rec.get::<i64, _>("id"))
    }

    /// Inserts or updates an artist and returns its ID.
    pub async fn upsert_artist(&self, name: &str) -> Result<i64, StorageError> {
        let mut conn = self.pool.acquire().await?;
        Self::upsert_artist_conn(&mut conn, name).await
    }

    /// Inserts or updates an album and returns its ID.
    pub async fn upsert_album(
        &self,
        title: &str,
        album_artist: &str,
        year: Option<i64>,
        cover_path: Option<&str>,
        release_mbid: Option<&str>,
    ) -> Result<i64, StorageError> {
        let mut conn = self.pool.acquire().await?;
        Self::upsert_album_conn(
            &mut conn,
            title,
            album_artist,
            year,
            cover_path,
            release_mbid,
        )
        .await
    }

    /// Atomically saves a scanned track along with its artist and album in one transaction.
    ///
    /// Prevents orphaned empty albums if persisting the track fails.
    pub async fn save_scanned_track(
        &self,
        track: &TrackRecord,
        album_title: &str,
        album_artist: &str,
        year: Option<i64>,
        cover_path: Option<&str>,
        release_mbid: Option<&str>,
    ) -> Result<i64, StorageError> {
        let mut tx = self.pool.begin().await?;
        Self::ensure_artist_conn(&mut tx, &track.artist).await?;
        let album_id = Self::upsert_album_conn(
            &mut tx,
            album_title,
            album_artist,
            year,
            cover_path,
            release_mbid,
        )
        .await?;
        let track_id = Self::upsert_track_conn(&mut tx, track, Some(album_id)).await?;
        tx.commit().await?;
        Ok(track_id)
    }

    /// Atomically saves a batch of scanned tracks along with their artists and albums in one transaction.
    ///
    /// Returns the persisted track IDs in slice order.
    pub async fn save_scanned_tracks(
        &self,
        tracks: &[ScannedTrack],
    ) -> Result<Vec<i64>, StorageError> {
        if tracks.is_empty() {
            return Ok(Vec::new());
        }

        let mut tx = self.pool.begin().await?;
        let mut seen_artists: HashSet<&str> = HashSet::new();
        // Cache `(album_title, album_artist) -> (album_id, has_year, has_cover, has_mbid)` within the tx.
        let mut seen_albums: HashMap<(&str, &str), (i64, bool, bool, bool)> = HashMap::new();
        let mut ids = Vec::with_capacity(tracks.len());

        for item in tracks {
            if seen_artists.insert(item.record.artist.as_str()) {
                Self::ensure_artist_conn(&mut tx, &item.record.artist).await?;
            }

            let album_key = (item.album_title.as_str(), item.album_artist.as_str());
            let need_upsert = match seen_albums.get(&album_key) {
                Some(&(_, has_year, has_cover, has_mbid)) => {
                    (item.year.is_some() && !has_year)
                        || (item.cover_path.is_some() && !has_cover)
                        || (item.release_mbid.is_some() && !has_mbid)
                }
                None => true,
            };

            let album_id = if need_upsert {
                let id = Self::upsert_album_conn(
                    &mut tx,
                    &item.album_title,
                    &item.album_artist,
                    item.year,
                    item.cover_path.as_deref(),
                    item.release_mbid.as_deref(),
                )
                .await?;
                let prev = seen_albums.get(&album_key).copied();
                let has_year = prev.is_some_and(|p| p.1) || item.year.is_some();
                let has_cover = prev.is_some_and(|p| p.2) || item.cover_path.is_some();
                let has_mbid = prev.is_some_and(|p| p.3) || item.release_mbid.is_some();
                seen_albums.insert(album_key, (id, has_year, has_cover, has_mbid));
                id
            } else {
                seen_albums[&album_key].0
            };

            let track_id = Self::upsert_track_conn(&mut tx, &item.record, Some(album_id)).await?;
            ids.push(track_id);
        }

        tx.commit().await?;
        Ok(ids)
    }

    /// Inserts or updates a track.
    pub async fn upsert_track(&self, track: &TrackRecord) -> Result<i64, StorageError> {
        let mut conn = self.pool.acquire().await?;
        Self::upsert_track_conn(&mut conn, track, None).await
    }

    /// Lists `(id, path)` for tracks whose `tag_version` is older than `min_tag_version`.
    pub async fn list_tracks_needing_tag_refresh(
        &self,
        min_tag_version: i64,
    ) -> Result<Vec<(i64, String)>, StorageError> {
        let rows =
            sqlx::query("SELECT id, path FROM tracks WHERE tag_version < ?1 ORDER BY id ASC;")
                .bind(min_tag_version)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("id"), r.get("path")))
            .collect())
    }

    /// Stores re-read tags and bumps `tag_version` for a batch of existing tracks.
    /// Also fills `albums.year` when an album currently has no release year.
    pub async fn update_track_tags_batch(
        &self,
        updates: &[RefreshedTags],
    ) -> Result<usize, StorageError> {
        if updates.is_empty() {
            return Ok(0);
        }
        let mut tx = self.pool.begin().await?;
        let mut updated = 0usize;
        for tags in updates {
            let res = sqlx::query(
                r#"
                UPDATE tracks
                SET genre = ?1,
                    year = ?2,
                    composer = ?3,
                    tag_version = MAX(tag_version, ?4)
                WHERE id = ?5;
                "#,
            )
            .bind(&tags.genre)
            .bind(tags.year)
            .bind(&tags.composer)
            .bind(tags.tag_version)
            .bind(tags.track_id)
            .execute(&mut *tx)
            .await?;
            updated += res.rows_affected() as usize;
        }

        // Once per album, however many of its tracks were read.
        let years: Vec<(i64, i64)> = updates
            .iter()
            .filter_map(|tags| Some((tags.track_id, tags.year?)))
            .collect();
        if !years.is_empty() {
            sqlx::query(
                r#"
                WITH years AS (
                    SELECT t.album_id, json_extract(y.value, '$[1]') AS year, MIN(y.key)
                    FROM json_each(?1) y
                    JOIN tracks t ON t.id = json_extract(y.value, '$[0]')
                    WHERE t.album_id IS NOT NULL
                    GROUP BY t.album_id
                )
                UPDATE albums SET year = years.year FROM years
                WHERE albums.id = years.album_id AND albums.year IS NULL;
                "#,
            )
            .bind(serde_json::to_string(&years)?)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(updated)
    }
}
