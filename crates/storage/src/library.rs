//! Music library operations: artists, albums, tracks, duplicates and path updates.

use crate::{
    AlbumRecord, ArtistRecord, Database, DuplicateGroup, RefreshedTags, ScannedTrack, StorageError,
    TrackRecord, TrackScanEntry,
};
use sqlx::{FromRow, Row};
use std::collections::{HashMap, HashSet};

const SQLITE_IN_CHUNK: usize = 500;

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

    async fn upsert_album_conn(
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

    async fn prune_album_if_empty_conn(
        conn: &mut sqlx::SqliteConnection,
        album_id: i64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            DELETE FROM albums
            WHERE id = ?1
              AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = ?1);
            "#,
        )
        .bind(album_id)
        .execute(conn)
        .await?;
        Ok(())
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

    /// Updates a track's detected or manually set BPM and musical key.
    pub async fn update_track_key_bpm(
        &self,
        track_id: i64,
        bpm: f64,
        initial_key: &str,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET bpm = ?1, initial_key = ?2 WHERE id = ?3;")
            .bind(bpm)
            .bind(initial_key)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Updates a track's computed ReplayGain values (Track Gain and Track Peak).
    pub async fn update_track_replaygain(
        &self,
        track_id: i64,
        track_gain: f64,
        track_peak: f64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "UPDATE tracks SET replaygain_track_gain = ?1, replaygain_track_peak = ?2 WHERE id = ?3;",
        )
        .bind(track_gain)
        .bind(track_peak)
        .bind(track_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Returns the stored BPM and musical key of a track.
    pub async fn get_track_key_bpm(
        &self,
        track_id: i64,
    ) -> Result<Option<(f64, String)>, StorageError> {
        let row = sqlx::query("SELECT bpm, initial_key FROM tracks WHERE id = ?1 LIMIT 1;")
            .bind(track_id)
            .fetch_optional(&self.pool)
            .await?;
        if let Some(r) = row {
            let bpm: Option<f64> = r.try_get("bpm").ok();
            let key: Option<String> = r.try_get("initial_key").ok();
            if let (Some(b), Some(k)) = (bpm, key) {
                return Ok(Some((b, k)));
            }
        }
        Ok(None)
    }

    /// Links a track to an album.
    pub async fn link_track_to_album(
        &self,
        track_id: i64,
        album_id: i64,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET album_id = ?1 WHERE id = ?2;")
            .bind(album_id)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    fn strip_file_scheme(s: &str) -> std::borrow::Cow<'_, str> {
        let stripped = domain::paths::strip_file_uri_str(s);
        if stripped.contains('%') {
            if let Some(decoded) = Self::percent_decode_utf8(&stripped) {
                return std::borrow::Cow::Owned(
                    domain::paths::strip_verbatim_prefix_str(&decoded).into_owned(),
                );
            }
        }
        stripped
    }

    fn percent_decode_utf8(input: &str) -> Option<String> {
        let bytes = input.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%' && i + 2 < bytes.len() {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
                let val = u8::from_str_radix(hex, 16).ok()?;
                out.push(val);
                i += 3;
            } else {
                out.push(bytes[i]);
                i += 1;
            }
        }
        String::from_utf8(out).ok()
    }

    fn path_candidates(raw: &str) -> Vec<String> {
        let clean = Self::strip_file_scheme(raw);
        let mut out = Vec::with_capacity(4);
        let mut push_unique = |s: String| {
            if !out.contains(&s) {
                out.push(s);
            }
        };
        push_unique(clean.to_string());
        if domain::paths::is_windows_path(&clean) {
            let back = clean.replace('/', "\\");
            let fwd = clean.replace('\\', "/");
            push_unique(back);
            push_unique(fwd.clone());
            push_unique(format!("file:///{fwd}"));
        } else {
            push_unique(format!("file://{clean}"));
        }
        out
    }

    fn in_placeholders(len: usize) -> String {
        std::iter::repeat_n("?", len).collect::<Vec<_>>().join(", ")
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

    /// Loads track IDs, album IDs, file sizes, and modification times keyed by path for incremental scans.
    pub async fn track_scan_index(&self) -> Result<HashMap<String, TrackScanEntry>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, path, album_id, file_size, modified_time, tag_version FROM tracks;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    r.get("path"),
                    TrackScanEntry {
                        id: r.get("id"),
                        album_id: r.get("album_id"),
                        file_size: r.get("file_size"),
                        modified_time: r.get("modified_time"),
                        tag_version: r.get("tag_version"),
                        visited: false,
                    },
                )
            })
            .collect())
    }

    /// Maps `(album_title, album_artist)` to `has_cover` so rescans can skip redundant cover hashing.
    pub async fn album_cover_status_map(
        &self,
    ) -> Result<HashMap<(String, String), bool>, StorageError> {
        let rows = sqlx::query(
            "SELECT title, album_artist, (cover_path IS NOT NULL AND cover_path != '') AS has_cover FROM albums;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    (r.get("title"), r.get("album_artist")),
                    r.get::<i64, _>("has_cover") != 0,
                )
            })
            .collect())
    }

    /// Maps track paths to their `album_id` for albums that currently have no cover path.
    pub async fn track_album_ids_without_cover(
        &self,
    ) -> Result<HashMap<String, i64>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT t.path, a.id AS album_id
            FROM tracks t
            JOIN albums a ON a.id = t.album_id
            WHERE a.cover_path IS NULL OR a.cover_path = '';
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("path"), r.get("album_id")))
            .collect())
    }

    /// Bulk-loads tracks and their album titles by path using chunks of 500 parameters.
    pub async fn get_tracks_with_album_by_paths(
        &self,
        paths: &[String],
    ) -> Result<HashMap<String, (TrackRecord, Option<String>)>, StorageError> {
        let mut out = HashMap::new();
        if paths.is_empty() {
            return Ok(out);
        }

        let unique: Vec<&str> = {
            let mut seen = HashSet::with_capacity(paths.len());
            paths
                .iter()
                .filter_map(|p| seen.insert(p.as_str()).then_some(p.as_str()))
                .collect()
        };

        for chunk in unique.chunks(SQLITE_IN_CHUNK) {
            let placeholders = Self::in_placeholders(chunk.len());
            let sql = format!(
                "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.path IN ({placeholders});"
            );
            let mut query = sqlx::query(&sql);
            for path in chunk {
                query = query.bind(*path);
            }
            let rows = query.fetch_all(&self.pool).await?;
            for row in rows {
                let record = TrackRecord::from_row(&row)?;
                let album_title: Option<String> = row.try_get("__album_title").ok();
                out.insert(record.path.clone(), (record, album_title));
            }
        }

        Ok(out)
    }

    /// Bulk-loads tracks and their album titles by track ID using chunks of 500 parameters.
    pub async fn get_tracks_with_album_by_ids(
        &self,
        ids: &[i64],
    ) -> Result<HashMap<i64, (TrackRecord, Option<String>)>, StorageError> {
        let mut out = HashMap::new();
        if ids.is_empty() {
            return Ok(out);
        }

        let unique: Vec<i64> = {
            let mut seen = HashSet::with_capacity(ids.len());
            ids.iter().copied().filter(|id| seen.insert(*id)).collect()
        };

        for chunk in unique.chunks(SQLITE_IN_CHUNK) {
            let placeholders = Self::in_placeholders(chunk.len());
            let sql = format!(
                "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id IN ({placeholders});"
            );
            let mut query = sqlx::query(&sql);
            for id in chunk {
                query = query.bind(*id);
            }
            let rows = query.fetch_all(&self.pool).await?;
            for row in rows {
                let record = TrackRecord::from_row(&row)?;
                let album_title: Option<String> = row.try_get("__album_title").ok();
                out.insert(record.id, (record, album_title));
            }
        }

        Ok(out)
    }

    /// Bulk-resolves track IDs by raw filesystem path or `file://` URI in chunks of 500.
    ///
    /// Returned map is keyed by each input string that matched a row in `tracks`.
    pub async fn find_track_ids_by_paths_or_uris(
        &self,
        paths_or_uris: &[String],
    ) -> Result<HashMap<String, i64>, StorageError> {
        let mut out = HashMap::new();
        if paths_or_uris.is_empty() {
            return Ok(out);
        }

        let mut candidate_set = HashSet::with_capacity(paths_or_uris.len() * 3);
        let mut per_raw: Vec<(&String, Vec<String>)> = Vec::with_capacity(paths_or_uris.len());
        for raw in paths_or_uris {
            let cands = Self::path_candidates(raw);
            for c in &cands {
                candidate_set.insert(c.clone());
            }
            per_raw.push((raw, cands));
        }
        let candidates: Vec<String> = candidate_set.into_iter().collect();
        let mut path_to_id: HashMap<String, i64> = HashMap::new();

        for chunk in candidates.chunks(SQLITE_IN_CHUNK) {
            let placeholders = Self::in_placeholders(chunk.len());
            let sql = format!(
                "SELECT id, path FROM tracks WHERE path IN ({placeholders}) \
                 UNION ALL SELECT track_id AS id, path FROM track_path_aliases WHERE path IN ({placeholders});"
            );
            let mut query = sqlx::query(&sql);
            for c in chunk.iter().chain(chunk.iter()) {
                query = query.bind(c);
            }
            let rows = query.fetch_all(&self.pool).await?;
            for row in rows {
                let id: i64 = row.get("id");
                let path: String = row.get("path");
                // A real track row wins over an alias of the same path.
                path_to_id.entry(path).or_insert(id);
            }
        }

        for (raw, cands) in per_raw {
            for c in &cands {
                if let Some(&id) = path_to_id.get(c) {
                    out.insert(raw.clone(), id);
                    break;
                }
            }
        }

        Ok(out)
    }

    /// Returns a track by its path on disk.
    pub async fn get_track_by_path(&self, path: &str) -> Result<Option<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>("SELECT * FROM tracks WHERE path = ?1 LIMIT 1;")
            .bind(path)
            .fetch_optional(&self.pool)
            .await?;

        Ok(res)
    }

    /// Returns a track and its optional album title in one `LEFT JOIN` query by path.
    pub async fn get_track_with_album_by_path(
        &self,
        path: &str,
    ) -> Result<Option<(TrackRecord, Option<String>)>, StorageError> {
        let row = sqlx::query(
            "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.path = ?1 LIMIT 1;",
        )
        .bind(path)
        .fetch_optional(&self.pool)
        .await?;
        match row {
            Some(row) => Ok(Some((
                TrackRecord::from_row(&row)?,
                row.try_get("__album_title").ok(),
            ))),
            None => Ok(None),
        }
    }

    /// Returns a track and its optional album title in one `LEFT JOIN` query by track ID.
    pub async fn get_track_with_album_by_id(
        &self,
        id: i64,
    ) -> Result<Option<(TrackRecord, Option<String>)>, StorageError> {
        let row = sqlx::query(
            "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id = ?1 LIMIT 1;",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        match row {
            Some(row) => Ok(Some((
                TrackRecord::from_row(&row)?,
                row.try_get("__album_title").ok(),
            ))),
            None => Ok(None),
        }
    }

    /// Finds a track by path or URI (handles `file://` prefix, Windows drive URIs, and
    /// separator variants).
    pub async fn find_track_by_path_or_uri(
        &self,
        path_or_uri: &str,
    ) -> Result<Option<TrackRecord>, StorageError> {
        let candidates = Self::path_candidates(path_or_uri);
        let placeholders = Self::in_placeholders(candidates.len());

        let track_sql = format!("SELECT * FROM tracks WHERE path IN ({placeholders}) LIMIT 1;");
        let mut query = sqlx::query_as::<_, TrackRecord>(&track_sql);
        for c in &candidates {
            query = query.bind(c);
        }
        let res = query.fetch_optional(&self.pool).await?;
        if res.is_some() {
            return Ok(res);
        }

        // A merged duplicate copy resolves to the track it was merged into.
        let alias_sql = format!(
            "SELECT t.* FROM track_path_aliases al JOIN tracks t ON t.id = al.track_id WHERE al.path IN ({placeholders}) LIMIT 1;"
        );
        let mut alias_query = sqlx::query_as::<_, TrackRecord>(&alias_sql);
        for c in &candidates {
            alias_query = alias_query.bind(c);
        }
        let aliased = alias_query.fetch_optional(&self.pool).await?;
        Ok(aliased)
    }

    /// Returns a track by its ID.
    pub async fn get_track_by_id(&self, id: i64) -> Result<Option<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>("SELECT * FROM tracks WHERE id = ?1 LIMIT 1;")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;

        Ok(res)
    }

    /// Returns every track in the library.
    pub async fn list_tracks(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks ORDER BY artist, album_id, track_no, title;",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(res)
    }

    /// Returns every album in the library.
    pub async fn list_albums(&self) -> Result<Vec<AlbumRecord>, StorageError> {
        let res = sqlx::query_as::<_, AlbumRecord>(
            "SELECT * FROM albums ORDER BY album_artist, year, title;",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(res)
    }

    /// The first track in `list_tracks` order along with its optional album title.
    pub async fn first_track_with_album(
        &self,
    ) -> Result<Option<(TrackRecord, Option<String>)>, StorageError> {
        let row = sqlx::query(
            "SELECT t.*, a.title AS __album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id ORDER BY t.artist, t.album_id, t.track_no, t.title LIMIT 1;",
        )
        .fetch_optional(&self.pool)
        .await?;
        match row {
            Some(row) => Ok(Some((
                TrackRecord::from_row(&row)?,
                row.try_get("__album_title").ok(),
            ))),
            None => Ok(None),
        }
    }

    /// The first track in `list_tracks` order (without loading the whole library).
    pub async fn first_track(&self) -> Result<Option<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks ORDER BY artist, album_id, track_no, title LIMIT 1;",
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns the total number of tracks in the library.
    pub async fn count_tracks(&self) -> Result<i64, StorageError> {
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM tracks;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count.0)
    }

    /// Returns the total number of albums in the library.
    pub async fn count_albums(&self) -> Result<i64, StorageError> {
        let count: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM albums;")
            .fetch_one(&self.pool)
            .await?;
        Ok(count.0)
    }

    /// Returns an album by its ID.
    pub async fn get_album_by_id(&self, id: i64) -> Result<Option<AlbumRecord>, StorageError> {
        let res = sqlx::query_as::<_, AlbumRecord>("SELECT * FROM albums WHERE id = ?1 LIMIT 1;")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;

        Ok(res)
    }

    /// Builds a queue item for a track, filling in the album title from the `albums` table.
    pub async fn queue_item_for_track(&self, track: &TrackRecord) -> domain::queue::QueueItem {
        let album_title = match track.album_id {
            Some(id) => self
                .get_album_by_id(id)
                .await
                .ok()
                .flatten()
                .map(|a| a.title),
            None => None,
        };
        track.to_queue_item(album_title)
    }

    /// Returns every artist.
    pub async fn list_artists(&self) -> Result<Vec<ArtistRecord>, StorageError> {
        let res = sqlx::query_as::<_, ArtistRecord>("SELECT * FROM artists ORDER BY name;")
            .fetch_all(&self.pool)
            .await?;

        Ok(res)
    }

    /// Finds groups of potential duplicate tracks in the library by normalised title and artist.
    pub async fn find_duplicate_tracks(&self) -> Result<Vec<DuplicateGroup>, StorageError> {
        // One query instead of a separate query per duplicate group (N+1).
        // SQLite computes the group key (LOWER/TRIM), so grouping matches the HAVING exactly.
        let rows = sqlx::query(
            r#"
            WITH dups AS (
                SELECT LOWER(TRIM(title)) AS nt, LOWER(TRIM(artist)) AS na, COUNT(*) AS cnt
                FROM tracks
                WHERE title != '' AND artist != ''
                GROUP BY LOWER(TRIM(title)), LOWER(TRIM(artist))
                HAVING cnt > 1
            )
            SELECT t.*, d.nt AS dup_title, d.na AS dup_artist, d.cnt AS dup_count
            FROM tracks t
            JOIN dups d ON LOWER(TRIM(t.title)) = d.nt AND LOWER(TRIM(t.artist)) = d.na
            ORDER BY d.cnt DESC, d.nt ASC, d.na ASC,
                     t.format ASC, t.bit_depth DESC, t.sample_rate DESC, t.file_size DESC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut groups: Vec<DuplicateGroup> = Vec::new();
        let mut current_key: Option<(String, String)> = None;
        for row in rows {
            let key: (String, String) = (row.get("dup_title"), row.get("dup_artist"));
            let track = TrackRecord::from_row(&row)?;
            if current_key.as_ref() != Some(&key) {
                groups.push(DuplicateGroup {
                    key: format!("{} — {}", track.artist, track.title),
                    count: row.get::<i64, _>("dup_count") as usize,
                    tracks: Vec::new(),
                });
                current_key = Some(key);
            }
            if let Some(group) = groups.last_mut() {
                group.tracks.push(track);
            }
        }

        Ok(groups)
    }

    /// Removes a track record from the database (e.g. during deduplication) and
    /// prunes its album if no tracks remain in it.
    pub async fn delete_track(&self, track_id: i64) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let album_id: Option<i64> =
            sqlx::query_scalar("SELECT album_id FROM tracks WHERE id = ?1 LIMIT 1;")
                .bind(track_id)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();
        sqlx::query("DELETE FROM tracks WHERE id = ?1;")
            .bind(track_id)
            .execute(&mut *tx)
            .await?;
        if let Some(aid) = album_id {
            Self::prune_album_if_empty_conn(&mut tx, aid).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Updates a track's file path in the database after a rename / move on disk.
    pub async fn update_track_path(
        &self,
        track_id: i64,
        new_path: &str,
    ) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET path = ?1 WHERE id = ?2;")
            .bind(new_path)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Deletes tracks by `(track_id, album_id)` in chunked statements inside one transaction
    /// and prunes any touched albums that become empty.
    pub async fn delete_tracks_by_ids(
        &self,
        entries: &[(i64, Option<i64>)],
    ) -> Result<usize, StorageError> {
        if entries.is_empty() {
            return Ok(0);
        }

        let stale_ids: Vec<i64> = entries.iter().map(|(id, _)| *id).collect();
        let touched_albums: HashSet<i64> = entries.iter().filter_map(|(_, aid)| *aid).collect();

        let mut tx = self.pool.begin().await?;
        for chunk in stale_ids.chunks(SQLITE_IN_CHUNK) {
            let placeholders = Self::in_placeholders(chunk.len());
            let sql = format!("DELETE FROM tracks WHERE id IN ({placeholders});");
            let mut query = sqlx::query(&sql);
            for id in chunk {
                query = query.bind(id);
            }
            query.execute(&mut *tx).await?;
        }
        for aid in touched_albums {
            Self::prune_album_if_empty_conn(&mut tx, aid).await?;
        }
        tx.commit().await?;
        Ok(stale_ids.len())
    }

    fn dir_prefix(root: &str) -> (String, bool) {
        let stripped = domain::paths::strip_verbatim_prefix_str(root);
        let is_win = domain::paths::is_windows_path(&stripped);
        let prefix = if is_win {
            format!("{}\\", stripped.replace('/', "\\").trim_end_matches('\\'))
        } else {
            let sep = if stripped.contains('\\') {
                '\\'
            } else if stripped.contains('/') {
                '/'
            } else {
                std::path::MAIN_SEPARATOR
            };
            format!("{}{sep}", stripped.trim_end_matches(['/', '\\']))
        };
        (prefix, is_win)
    }

    /// `(track_id, path, album_id)` of every track inside the `root` directory.
    pub async fn tracks_under(
        &self,
        root: &str,
    ) -> Result<Vec<(i64, String, Option<i64>)>, StorageError> {
        let (prefix, is_win) = Self::dir_prefix(root);
        if is_win {
            let lower_prefix = prefix.to_ascii_lowercase();
            let lower_fwd = lower_prefix.replace('\\', "/");
            Ok(sqlx::query_as(
                "SELECT id, path, album_id FROM tracks \
                 WHERE (LOWER(path) >= ?1 AND LOWER(path) < ?1 || char(0x10FFFF)) \
                    OR (LOWER(path) >= ?2 AND LOWER(path) < ?2 || char(0x10FFFF));",
            )
            .bind(&lower_prefix)
            .bind(&lower_fwd)
            .fetch_all(&self.pool)
            .await?)
        } else {
            Ok(sqlx::query_as(
                "SELECT id, path, album_id FROM tracks WHERE path >= ?1 AND path < ?1 || char(0x10FFFF);",
            )
            .bind(&prefix)
            .fetch_all(&self.pool)
            .await?)
        }
    }

    /// Number of tracks inside the `root` directory.
    pub async fn count_tracks_under(&self, root: &str) -> Result<i64, StorageError> {
        let (prefix, is_win) = Self::dir_prefix(root);
        if is_win {
            let lower_prefix = prefix.to_ascii_lowercase();
            let lower_fwd = lower_prefix.replace('\\', "/");
            Ok(sqlx::query_scalar(
                "SELECT COUNT(*) FROM tracks \
                 WHERE (LOWER(path) >= ?1 AND LOWER(path) < ?1 || char(0x10FFFF)) \
                    OR (LOWER(path) >= ?2 AND LOWER(path) < ?2 || char(0x10FFFF));",
            )
            .bind(&lower_prefix)
            .bind(&lower_fwd)
            .fetch_one(&self.pool)
            .await?)
        } else {
            Ok(sqlx::query_scalar(
                "SELECT COUNT(*) FROM tracks WHERE path >= ?1 AND path < ?1 || char(0x10FFFF);",
            )
            .bind(&prefix)
            .fetch_one(&self.pool)
            .await?)
        }
    }

    /// Updates a track's metadata in the SQLite database.
    #[allow(clippy::too_many_arguments)]
    pub async fn update_track_metadata(
        &self,
        track_id: i64,
        title: &str,
        artist: &str,
        album_artist: Option<&str>,
        track_no: Option<i64>,
        disc_no: Option<i64>,
        album_title: Option<&str>,
        year: Option<i64>,
        genre: Option<&str>,
        composer: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let old_album_id: Option<i64> =
            sqlx::query_scalar("SELECT album_id FROM tracks WHERE id = ?1 LIMIT 1;")
                .bind(track_id)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();

        let mut album_id = None;
        if let Some(al_title) = album_title {
            let al_artist = album_artist.unwrap_or(artist);
            let id =
                Self::upsert_album_conn(&mut tx, al_title, al_artist, year, None, None).await?;
            album_id = Some(id);
        }

        let normalized_genre = genre.and_then(|g| domain::genre::join_genres([g]));
        let normalized_composer = composer.and_then(|c| domain::genre::join_genres([c]));

        sqlx::query(
            r#"
            UPDATE tracks
            SET title = ?1,
                artist = ?2,
                album_artist = ?3,
                album_artist_tag = NULLIF(TRIM(?3), ''),
                album_id = COALESCE(?4, album_id),
                track_no = ?5,
                disc_no = ?6,
                genre = ?7,
                year = ?8,
                tag_version = MAX(tag_version, ?9),
                composer = ?10
            WHERE id = ?11;
            "#,
        )
        .bind(title)
        .bind(artist)
        .bind(album_artist)
        .bind(album_id)
        .bind(track_no)
        .bind(disc_no)
        .bind(normalized_genre)
        .bind(year)
        .bind(crate::CURRENT_TAG_VERSION)
        .bind(normalized_composer)
        .bind(track_id)
        .execute(&mut *tx)
        .await?;

        if let (Some(old_aid), Some(new_aid)) = (old_album_id, album_id) {
            if old_aid != new_aid {
                Self::prune_album_if_empty_conn(&mut tx, old_aid).await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// Marks the tracks matching `paths` with an origin marker (e.g. `"ytdlp"`) and optional
    /// source URL. Returns the number of updated rows.
    pub async fn mark_tracks_source(
        &self,
        paths: &[String],
        source: &str,
        source_url: Option<&str>,
    ) -> Result<u64, StorageError> {
        if paths.is_empty() {
            return Ok(0);
        }

        let mut updated = 0u64;
        for chunk in paths.chunks(SQLITE_IN_CHUNK) {
            let placeholders = Self::in_placeholders(chunk.len());
            let sql = format!(
                "UPDATE tracks SET source = ?, source_url = COALESCE(?, source_url) WHERE path IN ({placeholders});"
            );
            let mut query = sqlx::query(&sql).bind(source).bind(source_url);
            for path in chunk {
                query = query.bind(path);
            }
            let res = query.execute(&self.pool).await?;
            updated += res.rows_affected();
        }
        Ok(updated)
    }
}
