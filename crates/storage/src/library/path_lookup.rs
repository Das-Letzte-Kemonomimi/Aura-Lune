//! Finding tracks by file, URI or folder.

use crate::sql_helpers::{
    SELECT_TRACK_WITH_ALBUM, SQLITE_IN_CHUNK, in_placeholders, track_with_album_from_row,
};
use crate::{Database, StorageError, TrackRecord};
use sqlx::Row;
use std::collections::{HashMap, HashSet};

impl Database {
    fn strip_file_scheme(s: &str) -> std::borrow::Cow<'_, str> {
        let stripped = domain::paths::strip_file_uri_str(s);
        if stripped.contains('%')
            && let Some(decoded) = Self::percent_decode_utf8(&stripped)
        {
            return std::borrow::Cow::Owned(
                domain::paths::strip_verbatim_prefix_str(&decoded).into_owned(),
            );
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
            let placeholders = in_placeholders(chunk.len());
            let sql = format!("{SELECT_TRACK_WITH_ALBUM} WHERE t.path IN ({placeholders});");
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
            for path in chunk {
                query = query.bind(*path);
            }
            let rows = query.fetch_all(&self.pool).await?;
            for row in rows {
                let (record, album_title) = track_with_album_from_row(&row)?;
                out.insert(record.path.clone(), (record, album_title));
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
            let placeholders = in_placeholders(chunk.len());
            let sql = format!(
                "SELECT id, path FROM tracks WHERE path IN ({placeholders}) \
                 UNION ALL SELECT track_id AS id, path FROM track_path_aliases WHERE path IN ({placeholders});"
            );
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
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
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SELECT_TRACK_WITH_ALBUM} WHERE t.path = ?1 LIMIT 1;"
        )))
        .bind(path)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(track_with_album_from_row).transpose()
    }

    /// Finds a track by path or URI (handles `file://` prefix, Windows drive URIs, and
    /// separator variants).
    pub async fn find_track_by_path_or_uri(
        &self,
        path_or_uri: &str,
    ) -> Result<Option<TrackRecord>, StorageError> {
        let candidates = Self::path_candidates(path_or_uri);
        let placeholders = in_placeholders(candidates.len());

        let track_sql = format!("SELECT * FROM tracks WHERE path IN ({placeholders}) LIMIT 1;");
        let mut query = sqlx::query_as::<_, TrackRecord>(sqlx::AssertSqlSafe(track_sql));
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
        let mut alias_query = sqlx::query_as::<_, TrackRecord>(sqlx::AssertSqlSafe(alias_sql));
        for c in &candidates {
            alias_query = alias_query.bind(c);
        }
        let aliased = alias_query.fetch_optional(&self.pool).await?;
        Ok(aliased)
    }

    /// Finds the track whose path is `name` or ends with it: a bare file name or a relative path.
    /// Of several, the one added first.
    pub async fn find_track_by_file_name(
        &self,
        name: &str,
    ) -> Result<Option<TrackRecord>, StorageError> {
        let tail = name.trim().replace('\\', "/");
        let tail = tail.trim_start_matches("./").trim_start_matches('/');
        if tail.is_empty() {
            return Ok(None);
        }
        if let Some(track) = self.find_track_by_path_or_uri(name.trim()).await? {
            return Ok(Some(track));
        }
        let track = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks \
             WHERE SUBSTR(REPLACE(path, '\\', '/'), -LENGTH(?1)) = ?1 COLLATE NOCASE \
             ORDER BY id LIMIT 1;",
        )
        .bind(format!("/{tail}"))
        .fetch_optional(&self.pool)
        .await?;
        Ok(track)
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
}
