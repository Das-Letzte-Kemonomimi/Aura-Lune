//! Merging duplicate track rows into one record, path aliases and the pre-refresh backup.
//!
//! A merge moves every play, playlist entry, bookmark and analysis result of the duplicate rows
//! to the keeper, sums the counters and deletes the duplicates. Paths of merged copies that still
//! exist become aliases, so the scanner never re-adds them and playing them counts for the keeper.

use crate::sql_helpers::{SQLITE_IN_CHUNK, in_placeholders, prune_empty_albums_conn};
use crate::{Database, StorageError};
use domain::album_grouping::album_title_key;
use domain::artist_credit::{artist_match_key, primary_artist_name};
use domain::library_dedupe::DedupeFacts;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqliteConnection};
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

/// The columns the library refresh needs to decide relinks and duplicate merges.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct RefreshTrackRow {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album_id: Option<i64>,
    pub album_title: Option<String>,
    pub disc_no: Option<i64>,
    pub track_no: Option<i64>,
    pub duration_ms: i64,
    pub format: String,
    pub sample_rate: i64,
    pub channels: i64,
    pub bit_depth: Option<i64>,
    pub file_size: i64,
    pub audio_md5: Option<String>,
}

impl RefreshTrackRow {
    /// What this row says about which recording it is.
    pub fn dedupe_facts(&self) -> DedupeFacts {
        DedupeFacts {
            audio_md5: self.audio_md5.clone(),
            format: self.format.clone(),
            sample_rate: self.sample_rate,
            channels: self.channels,
            ..song_facts(
                &self.path,
                &self.title,
                &self.artist,
                self.album_title.as_deref(),
                (self.disc_no, self.track_no),
                self.duration_ms,
            )
        }
    }
}

/// The facts tags give about a song. The path may come from another system, so both separators count.
pub(crate) fn song_facts(
    path: &str,
    title: &str,
    artist: &str,
    album: Option<&str>,
    (disc_no, track_no): (Option<i64>, Option<i64>),
    duration_ms: i64,
) -> DedupeFacts {
    let file_name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    DedupeFacts {
        title_key: album_title_key(title),
        primary_artist_key: artist_match_key(&primary_artist_name(artist)),
        album_key: album_title_key(album.unwrap_or_default()),
        disc_no,
        track_no,
        duration_ms,
        file_stem: Path::new(file_name)
            .file_stem()
            .map(|stem| stem.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
        ..DedupeFacts::default()
    }
}

/// One keeper and the duplicates to merge into it, see [`Database::merge_tracks`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackMerge {
    pub keeper_id: i64,
    pub dup_ids: Vec<i64>,
    pub alias_paths: Vec<String>,
}

/// What [`Database::merge_tracks`] changed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergeOutcome {
    /// Duplicate rows deleted after their data moved to the keeper.
    pub merged: usize,
    /// Alias paths recorded for the keeper.
    pub aliases_added: usize,
}

/// Tables whose rows simply follow the track (no per-track uniqueness).
const MOVABLE_TABLES: &[&str] = &["play_events", "track_bookmarks", "stem_projects"];

/// Analysis caches that keep one row per track by convention (no unique constraint), each with an
/// SQL test for rows that hold the listener's own work. Such a row wins, then the keeper's own
/// one, then the one analysed last.
const ONE_ROW_CACHES: &[(&str, &str)] = &[
    (
        "track_chords",
        "TRIM(COALESCE(user_overrides_json, '')) NOT IN ('', '[]', '{}')",
    ),
    ("track_transcriptions", "0"),
    ("stem_tracks", "0"),
];

/// Tables keyed by `track_id`: `UPDATE OR IGNORE` keeps the keeper's row on conflict.
const KEYED_TABLES: &[&str] = &[
    "track_waveforms",
    "track_silence_bounds",
    "playlist_tracks",
    "track_credits",
    "track_embeddings",
    "track_origins",
];

/// Binds `?1` = keeper, `?2..` = the duplicate ids.
fn bind_keeper_and_ids(
    sql: String,
    keeper_id: i64,
    dups: &[i64],
) -> sqlx::query::Query<'static, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    let mut q = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(keeper_id);
    for id in dups {
        q = q.bind(*id);
    }
    q
}

impl Database {
    /// Merges `dup_ids` into `keeper_id` in one transaction and records `alias_paths` (paths of
    /// merged copies that still exist; the caller checks the file system) as aliases of the keeper.
    pub async fn merge_tracks(
        &self,
        keeper_id: i64,
        dup_ids: &[i64],
        alias_paths: &[String],
    ) -> Result<MergeOutcome, StorageError> {
        self.merge_tracks_batch(&[TrackMerge {
            keeper_id,
            dup_ids: dup_ids.to_vec(),
            alias_paths: alias_paths.to_vec(),
        }])
        .await
    }

    /// [`Self::merge_tracks`] for several keepers in one transaction.
    pub async fn merge_tracks_batch(
        &self,
        merges: &[TrackMerge],
    ) -> Result<MergeOutcome, StorageError> {
        let mut tx = self.pool.begin().await?;
        let mut outcome = MergeOutcome::default();
        for merge in merges {
            Self::merge_conn(&mut tx, merge, &mut outcome).await?;
        }
        tx.commit().await?;
        if outcome.merged > 0 {
            // Embeddings may have moved to a keeper.
            self.sounds.clear().await;
        }
        Ok(outcome)
    }

    async fn merge_conn(
        conn: &mut SqliteConnection,
        merge: &TrackMerge,
        outcome: &mut MergeOutcome,
    ) -> Result<(), StorageError> {
        let keeper_id = merge.keeper_id;
        // Sorted, so that merging the same copies always gives the same result. What a copy adds
        // only where the keeper has nothing (KEYED_TABLES, the tempo, the key) comes from the first
        // chunk that has it: from an older copy, but not always from the oldest one.
        let dups: Vec<i64> = merge
            .dup_ids
            .iter()
            .copied()
            .filter(|id| *id != keeper_id)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        if dups.is_empty() {
            return Ok(());
        }
        for (table, is_own_work) in ONE_ROW_CACHES {
            Self::merge_one_row_cache_conn(conn, table, is_own_work, keeper_id, &dups).await?;
        }

        let mut touched_albums: HashSet<i64> = HashSet::new();
        for chunk in dups.chunks(SQLITE_IN_CHUNK) {
            let albums = Self::merge_chunk_conn(conn, keeper_id, chunk).await?;
            touched_albums.extend(albums);
            outcome.merged += chunk.len();
        }

        let now: i64 = sqlx::query_scalar("SELECT CAST(strftime('%s', 'now') AS INTEGER);")
            .fetch_one(&mut *conn)
            .await?;
        let keeper_path: Option<String> =
            sqlx::query_scalar("SELECT path FROM tracks WHERE id = ?1;")
                .bind(keeper_id)
                .fetch_optional(&mut *conn)
                .await?;
        for path in &merge.alias_paths {
            if keeper_path.as_deref() == Some(path.as_str()) {
                continue;
            }
            let res = sqlx::query(
                "INSERT OR REPLACE INTO track_path_aliases (path, track_id, merged_at) VALUES (?1, ?2, ?3);",
            )
            .bind(path)
            .bind(keeper_id)
            .bind(now)
            .execute(&mut *conn)
            .await?;
            outcome.aliases_added += res.rows_affected() as usize;
        }

        prune_empty_albums_conn(conn, &Vec::from_iter(touched_albums)).await
    }

    /// Moves the data of one chunk of duplicates to the keeper, folds their counters into it and
    /// deletes them. Returns the album ids the duplicates belonged to.
    async fn merge_chunk_conn(
        conn: &mut SqliteConnection,
        keeper_id: i64,
        dups: &[i64],
    ) -> Result<Vec<i64>, StorageError> {
        let ph = in_placeholders(dups.len());
        // `?1` is the keeper; `?2..` are the duplicates (positional binds continue after ?1).
        let dup_list = (2..dups.len() + 2)
            .map(|n| format!("?{n}"))
            .collect::<Vec<_>>()
            .join(", ");

        for table in MOVABLE_TABLES {
            bind_keeper_and_ids(
                format!("UPDATE {table} SET track_id = ?1 WHERE track_id IN ({dup_list});"),
                keeper_id,
                dups,
            )
            .execute(&mut *conn)
            .await?;
        }
        for table in KEYED_TABLES {
            bind_keeper_and_ids(
                format!(
                    "UPDATE OR IGNORE {table} SET track_id = ?1 WHERE track_id IN ({dup_list});"
                ),
                keeper_id,
                dups,
            )
            .execute(&mut *conn)
            .await?;
        }
        Self::merge_playback_bookmark_conn(conn, keeper_id, dups).await?;
        bind_keeper_and_ids(
            format!("UPDATE track_path_aliases SET track_id = ?1 WHERE track_id IN ({dup_list});"),
            keeper_id,
            dups,
        )
        .execute(&mut *conn)
        .await?;

        Self::fold_track_counters_conn(conn, keeper_id, &dup_list, dups).await?;

        let albums: Vec<i64> = {
            let sql = format!(
                "SELECT DISTINCT album_id FROM tracks WHERE id IN ({ph}) AND album_id IS NOT NULL;"
            );
            let mut q = sqlx::query_scalar(sqlx::AssertSqlSafe(sql));
            for id in dups {
                q = q.bind(*id);
            }
            q.fetch_all(&mut *conn).await?
        };
        let sql = format!("DELETE FROM tracks WHERE id IN ({ph});");
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
        for id in dups {
            q = q.bind(*id);
        }
        q.execute(&mut *conn).await?;
        Ok(albums)
    }

    /// Leaves the keeper with the best row of one of the [`ONE_ROW_CACHES`], chosen among all the
    /// copies. Only one track gives its rows: several rows for a track would count its plays more
    /// than once in the Recap.
    ///
    /// When several copies hold the listener's own work, only one of them is kept. That is the one
    /// analysed last, which is not always the one corrected last: the time of a correction is not
    /// saved.
    async fn merge_one_row_cache_conn(
        conn: &mut SqliteConnection,
        table: &str,
        is_own_work: &str,
        keeper_id: i64,
        dups: &[i64],
    ) -> Result<(), StorageError> {
        // (own work, of the keeper, row id, track id): the greatest one wins.
        let mut best: Option<(bool, bool, i64, i64)> = None;
        for chunk in dups.chunks(SQLITE_IN_CHUNK) {
            let sql = format!(
                "SELECT {is_own_work} AS own_work, track_id = ?1 AS of_keeper, id, track_id \
                 FROM {table} WHERE track_id IN (?1, {}) \
                 ORDER BY own_work DESC, of_keeper DESC, id DESC LIMIT 1;",
                in_placeholders(chunk.len())
            );
            let mut q = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(keeper_id);
            for id in chunk {
                q = q.bind(*id);
            }
            best = best.max(q.fetch_optional(&mut *conn).await?);
        }
        let Some((_, false, _, source_id)) = best else {
            return Ok(());
        };
        let clear_keeper = format!("DELETE FROM {table} WHERE track_id = ?1;");
        sqlx::query(sqlx::AssertSqlSafe(clear_keeper))
            .bind(keeper_id)
            .execute(&mut *conn)
            .await?;
        let move_rows = format!("UPDATE {table} SET track_id = ?1 WHERE track_id = ?2;");
        sqlx::query(sqlx::AssertSqlSafe(move_rows))
            .bind(keeper_id)
            .bind(source_id)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    /// The resume position (`playback_bookmarks`, one row per track) keeps the newest one.
    async fn merge_playback_bookmark_conn(
        conn: &mut SqliteConnection,
        keeper_id: i64,
        dups: &[i64],
    ) -> Result<(), StorageError> {
        let sql = format!(
            "SELECT track_id FROM playback_bookmarks WHERE track_id IN (?1, {}) \
             ORDER BY updated_at DESC, track_id = ?1 DESC LIMIT 1;",
            (2..dups.len() + 2)
                .map(|n| format!("?{n}"))
                .collect::<Vec<_>>()
                .join(", ")
        );
        let mut q = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql)).bind(keeper_id);
        for id in dups {
            q = q.bind(*id);
        }
        let Some(newest) = q.fetch_optional(&mut *conn).await? else {
            return Ok(());
        };
        if newest == keeper_id {
            return Ok(());
        }
        sqlx::query("DELETE FROM playback_bookmarks WHERE track_id = ?1;")
            .bind(keeper_id)
            .execute(&mut *conn)
            .await?;
        sqlx::query("UPDATE playback_bookmarks SET track_id = ?1 WHERE track_id = ?2;")
            .bind(keeper_id)
            .bind(newest)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    /// Keeper counters: plays and listening time summed, last play / favourite as the maximum,
    /// the keeper's rating unless unset, the earliest `added_at`, analysis values filled in.
    async fn fold_track_counters_conn(
        conn: &mut SqliteConnection,
        keeper_id: i64,
        dup_list: &str,
        dups: &[i64],
    ) -> Result<(), StorageError> {
        let sql = format!(
            r#"
            WITH d AS (SELECT * FROM tracks WHERE id IN ({dup_list}))
            UPDATE tracks SET
                play_count = COALESCE(play_count, 0) + (SELECT COALESCE(SUM(play_count), 0) FROM d),
                total_play_time_ms = COALESCE(total_play_time_ms, 0)
                    + (SELECT COALESCE(SUM(total_play_time_ms), 0) FROM d),
                last_played_at = (SELECT MAX(v) FROM (
                    SELECT last_played_at AS v FROM d UNION ALL SELECT tracks.last_played_at)),
                is_favorite = MAX(COALESCE(is_favorite, 0), (SELECT COALESCE(MAX(is_favorite), 0) FROM d)),
                rating = CASE WHEN COALESCE(rating, 0) > 0 THEN rating
                              ELSE (SELECT COALESCE(MAX(rating), 0) FROM d) END,
                added_at = COALESCE((SELECT MIN(v) FROM (
                    SELECT NULLIF(added_at, 0) AS v FROM d UNION ALL SELECT NULLIF(tracks.added_at, 0))), 0),
                bpm = COALESCE(bpm, (SELECT bpm FROM d WHERE bpm IS NOT NULL LIMIT 1)),
                initial_key = COALESCE(initial_key, (SELECT initial_key FROM d WHERE initial_key IS NOT NULL LIMIT 1)),
                replaygain_track_gain = COALESCE(replaygain_track_gain,
                    (SELECT replaygain_track_gain FROM d WHERE replaygain_track_gain IS NOT NULL LIMIT 1)),
                replaygain_track_peak = COALESCE(replaygain_track_peak,
                    (SELECT replaygain_track_peak FROM d WHERE replaygain_track_peak IS NOT NULL LIMIT 1))
            WHERE id = ?1;
            "#
        );
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(keeper_id);
        for id in dups {
            q = q.bind(*id);
        }
        q.execute(&mut *conn).await?;
        Ok(())
    }

    /// Every track with its album title, for the library refresh.
    pub async fn list_refresh_rows(&self) -> Result<Vec<RefreshTrackRow>, StorageError> {
        let rows = sqlx::query_as::<_, RefreshTrackRow>(
            "SELECT t.id, t.path, t.title, t.artist, t.album_id, a.title AS album_title, t.disc_no,
                    t.track_no, t.duration_ms, t.format, t.sample_rate, t.channels, t.bit_depth,
                    t.file_size, t.audio_md5
             FROM tracks t LEFT JOIN albums a ON a.id = t.album_id ORDER BY t.id;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    /// Every alias path (merged duplicate copies).
    pub async fn track_alias_paths(&self) -> Result<HashSet<String>, StorageError> {
        let rows: Vec<String> = sqlx::query_scalar("SELECT path FROM track_path_aliases;")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().collect())
    }

    /// `(alias path, track id)` for every alias.
    pub async fn list_track_aliases(&self) -> Result<Vec<(String, i64)>, StorageError> {
        let rows = sqlx::query("SELECT path, track_id FROM track_path_aliases ORDER BY track_id;")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("path"), r.get("track_id")))
            .collect())
    }

    /// The keepers' files are gone but a merged copy of each is still there: the copy becomes the
    /// track's path and stops being an alias. Takes `(track id, alias path)` pairs.
    pub async fn promote_aliases(&self, promotions: &[(i64, String)]) -> Result<(), StorageError> {
        if promotions.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for (track_id, alias_path) in promotions {
            let deleted =
                sqlx::query("DELETE FROM track_path_aliases WHERE path = ?1 AND track_id = ?2;")
                    .bind(alias_path)
                    .bind(track_id)
                    .execute(&mut *tx)
                    .await?;
            if deleted.rows_affected() > 0 {
                sqlx::query("UPDATE tracks SET path = ?1 WHERE id = ?2;")
                    .bind(alias_path)
                    .bind(track_id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// Changes the paths of tracks and merged copies whose files are the same under a new
    /// spelling. Takes `(old, new)` pairs; the new paths must not be in use.
    pub async fn respell_paths(&self, paths: &[(&str, &str)]) -> Result<(), StorageError> {
        if paths.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for (old, new) in paths {
            for sql in [
                "UPDATE tracks SET path = ?2 WHERE path = ?1;",
                "UPDATE track_path_aliases SET path = ?2 WHERE path = ?1;",
            ] {
                sqlx::query(sql)
                    .bind(old)
                    .bind(new)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// Which of these paths belong to merged copies.
    pub async fn aliases_among(&self, paths: &[&str]) -> Result<HashSet<String>, StorageError> {
        let found: Vec<String> = sqlx::query_scalar(
            "SELECT path FROM track_path_aliases WHERE path IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(paths)?)
        .fetch_all(&self.pool)
        .await?;
        Ok(found.into_iter().collect())
    }

    /// Forgets aliases whose files no longer exist (the caller checks the file system).
    pub async fn delete_alias_paths(&self, paths: &[String]) -> Result<usize, StorageError> {
        let mut removed = 0usize;
        let mut tx = self.pool.begin().await?;
        for chunk in paths.chunks(SQLITE_IN_CHUNK) {
            let sql = format!(
                "DELETE FROM track_path_aliases WHERE path IN ({});",
                in_placeholders(chunk.len())
            );
            let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
            for p in chunk {
                q = q.bind(p);
            }
            removed += q.execute(&mut *tx).await?.rows_affected() as usize;
        }
        tx.commit().await?;
        Ok(removed)
    }

    /// Writes a consistent copy of the whole database to `dest` (`VACUUM INTO`).
    /// `dest` must not exist yet.
    pub async fn library_backup_into(&self, dest: &Path) -> Result<(), StorageError> {
        sqlx::query("VACUUM INTO ?1;")
            .bind(dest.to_string_lossy())
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
