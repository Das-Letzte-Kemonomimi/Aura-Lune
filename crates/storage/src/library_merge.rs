//! Merging duplicate track rows into one record, path aliases and the pre-refresh backup.
//!
//! A merge moves every play, playlist entry, bookmark and analysis result of the duplicate rows
//! to the keeper, sums the counters and deletes the duplicates. Paths of merged copies that still
//! exist become aliases, so the scanner never re-adds them and playing them counts for the keeper.

use crate::{Database, StorageError};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqliteConnection};
use std::collections::HashSet;
use std::path::Path;

const SQLITE_IN_CHUNK: usize = 500;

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

/// Analysis caches that keep one row per track by convention (no unique constraint): the
/// keeper's own row wins, otherwise the first duplicate's row moves over.
const ONE_ROW_CACHES: &[&str] = &["track_chords", "track_transcriptions", "stem_tracks"];

/// Tables keyed by `track_id`: `UPDATE OR IGNORE` keeps the keeper's row on conflict.
const KEYED_TABLES: &[&str] = &[
    "track_waveforms",
    "track_silence_bounds",
    "playlist_tracks",
    "track_credits",
    "track_embeddings",
];

fn placeholders(len: usize) -> String {
    std::iter::repeat_n("?", len).collect::<Vec<_>>().join(", ")
}

/// Binds `?1` = keeper, `?2..` = the duplicate ids.
fn bind_keeper_and_ids<'q>(
    sql: &'q str,
    keeper_id: i64,
    dups: &[i64],
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>> {
    let mut q = sqlx::query(sql).bind(keeper_id);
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
        let dups: Vec<i64> = dup_ids
            .iter()
            .copied()
            .filter(|id| *id != keeper_id)
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        if dups.is_empty() {
            return Ok(MergeOutcome::default());
        }

        let mut tx = self.pool.begin().await?;
        let mut outcome = MergeOutcome::default();
        let mut touched_albums: HashSet<i64> = HashSet::new();
        for chunk in dups.chunks(SQLITE_IN_CHUNK) {
            let albums = Self::merge_chunk_conn(&mut tx, keeper_id, chunk).await?;
            touched_albums.extend(albums);
            outcome.merged += chunk.len();
        }

        let now: i64 = sqlx::query_scalar("SELECT CAST(strftime('%s', 'now') AS INTEGER);")
            .fetch_one(&mut *tx)
            .await?;
        let keeper_path: Option<String> =
            sqlx::query_scalar("SELECT path FROM tracks WHERE id = ?1;")
                .bind(keeper_id)
                .fetch_optional(&mut *tx)
                .await?;
        for path in alias_paths {
            if keeper_path.as_deref() == Some(path.as_str()) {
                continue;
            }
            let res = sqlx::query(
                "INSERT OR REPLACE INTO track_path_aliases (path, track_id, merged_at) VALUES (?1, ?2, ?3);",
            )
            .bind(path)
            .bind(keeper_id)
            .bind(now)
            .execute(&mut *tx)
            .await?;
            outcome.aliases_added += res.rows_affected() as usize;
        }

        for album_id in touched_albums {
            Self::prune_empty_album_conn(&mut tx, album_id).await?;
        }
        tx.commit().await?;
        // Embeddings may have moved to the keeper.
        self.sounds.clear().await;
        Ok(outcome)
    }

    pub(crate) async fn prune_empty_album_conn(
        conn: &mut SqliteConnection,
        album_id: i64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "DELETE FROM albums WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM tracks WHERE album_id = ?1);",
        )
        .bind(album_id)
        .execute(conn)
        .await?;
        Ok(())
    }

    /// Moves the data of one chunk of duplicates to the keeper, folds their counters into it and
    /// deletes them. Returns the album ids the duplicates belonged to.
    async fn merge_chunk_conn(
        conn: &mut SqliteConnection,
        keeper_id: i64,
        dups: &[i64],
    ) -> Result<Vec<i64>, StorageError> {
        let ph = placeholders(dups.len());
        // `?1` is the keeper; `?2..` are the duplicates (positional binds continue after ?1).
        let dup_list = (2..dups.len() + 2)
            .map(|n| format!("?{n}"))
            .collect::<Vec<_>>()
            .join(", ");

        for table in MOVABLE_TABLES {
            bind_keeper_and_ids(
                &format!("UPDATE {table} SET track_id = ?1 WHERE track_id IN ({dup_list});"),
                keeper_id,
                dups,
            )
            .execute(&mut *conn)
            .await?;
        }
        for table in ONE_ROW_CACHES {
            for dup in dups {
                sqlx::query(&format!(
                    "UPDATE {table} SET track_id = ?1 WHERE track_id = ?2 \
                     AND NOT EXISTS (SELECT 1 FROM {table} WHERE track_id = ?1);"
                ))
                .bind(keeper_id)
                .bind(*dup)
                .execute(&mut *conn)
                .await?;
            }
        }
        for table in KEYED_TABLES {
            bind_keeper_and_ids(
                &format!(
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
            &format!("UPDATE track_path_aliases SET track_id = ?1 WHERE track_id IN ({dup_list});"),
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
            let mut q = sqlx::query_scalar(&sql);
            for id in dups {
                q = q.bind(*id);
            }
            q.fetch_all(&mut *conn).await?
        };
        let sql = format!("DELETE FROM tracks WHERE id IN ({ph});");
        let mut q = sqlx::query(&sql);
        for id in dups {
            q = q.bind(*id);
        }
        q.execute(&mut *conn).await?;
        Ok(albums)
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
        let mut q = sqlx::query_scalar::<_, i64>(&sql).bind(keeper_id);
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
        let mut q = sqlx::query(&sql).bind(keeper_id);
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
                placeholders(chunk.len())
            );
            let mut q = sqlx::query(&sql);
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
        // The target is written as an SQL string literal with single quotes doubled.
        let target = dest.to_string_lossy().replace('\'', "''");
        sqlx::query(&format!("VACUUM INTO '{target}';"))
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
