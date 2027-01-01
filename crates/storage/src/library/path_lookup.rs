//! Finding tracks by file, URI or folder.

use crate::sql_helpers::{SELECT_TRACK_WITH_ALBUM, track_with_album_from_row};
use crate::{Database, StorageError, TrackRecord};
use std::collections::HashMap;

impl Database {
    /// Every spelling a stored path may have, the most likely one first. In a `file://` URI `%20`
    /// means a space; in a plain path it is more likely part of the name.
    fn path_candidates(raw: &str) -> Vec<String> {
        let as_written = domain::paths::strip_file_uri_str(raw).into_owned();
        let decoded = as_written
            .contains('%')
            .then(|| domain::percent::decode(&as_written))
            .flatten()
            .map(|path| domain::paths::strip_verbatim_prefix_str(&path).into_owned());
        let readings = if domain::paths::has_file_scheme(raw) {
            [decoded, Some(as_written)]
        } else {
            [Some(as_written), decoded]
        };

        let mut out: Vec<String> = Vec::with_capacity(8);
        let mut push_unique = |s: String| {
            if !out.contains(&s) {
                out.push(s);
            }
        };
        for path in readings.into_iter().flatten() {
            if domain::paths::is_windows_path(&path) {
                let back = path.replace('/', "\\");
                let fwd = path.replace('\\', "/");
                push_unique(path);
                push_unique(back);
                push_unique(fwd.clone());
                push_unique(format!("file:///{fwd}"));
            } else {
                let uri = format!("file://{path}");
                push_unique(path);
                push_unique(uri);
            }
        }
        out
    }

    /// Bulk-loads tracks and their album titles by path.
    pub async fn get_tracks_with_album_by_paths(
        &self,
        paths: &[String],
    ) -> Result<HashMap<String, (TrackRecord, Option<String>)>, StorageError> {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SELECT_TRACK_WITH_ALBUM} WHERE t.path IN (SELECT value FROM json_each(?1));"
        )))
        .bind(serde_json::to_string(paths)?)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|row| {
                let found = track_with_album_from_row(row)?;
                Ok((found.0.path.clone(), found))
            })
            .collect()
    }

    /// Bulk-resolves track IDs by raw filesystem path or `file://` URI.
    ///
    /// Returned map is keyed by each input string that matched a row in `tracks`.
    pub async fn find_track_ids_by_paths_or_uris(
        &self,
        paths_or_uris: &[String],
    ) -> Result<HashMap<String, i64>, StorageError> {
        let wanted: Vec<(&String, Vec<String>)> = paths_or_uris
            .iter()
            .map(|raw| (raw, Self::path_candidates(raw)))
            .collect();
        let candidates: Vec<&String> = wanted.iter().flat_map(|(_, spellings)| spellings).collect();
        // A real track row comes last, so it wins over an alias of the same path.
        let known: HashMap<String, i64> = sqlx::query_as::<_, (String, i64)>(
            "SELECT path, track_id FROM track_path_aliases
             WHERE path IN (SELECT value FROM json_each(?1))
             UNION ALL
             SELECT path, id FROM tracks WHERE path IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(&candidates)?)
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect();
        Ok(wanted
            .into_iter()
            .filter_map(|(raw, spellings)| {
                let id = spellings.iter().find_map(|path| known.get(path))?;
                Some((raw.clone(), *id))
            })
            .collect())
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
        // The bulk lookup knows which spelling goes first, and that a merged duplicate copy stands
        // for the track it was merged into.
        let found = self
            .find_track_ids_by_paths_or_uris(&[path_or_uri.to_string()])
            .await?;
        match found.get(path_or_uri) {
            Some(&id) => self.get_track_by_id(id).await,
            None => Ok(None),
        }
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

    /// The condition for a path inside the `root` directory, and what to bind as `?1` and `?2`. In
    /// a Windows path the case does not matter, nor which separator it was saved with.
    fn inside_directory(root: &str) -> (String, [String; 2]) {
        let root = domain::paths::strip_verbatim_prefix_str(root);
        let (column, prefixes) = if domain::paths::is_windows_path(&root) {
            let folder = root.to_ascii_lowercase().replace('\\', "/");
            let prefix = format!("{}/", folder.trim_end_matches('/'));
            ("LOWER(path)", [prefix.replace('/', "\\"), prefix])
        } else {
            let prefix = format!("{}/", root.trim_end_matches('/'));
            ("path", [prefix.clone(), prefix])
        };
        let condition = format!(
            "(({column} >= ?1 AND {column} < ?1 || char(0x10FFFF))
              OR ({column} >= ?2 AND {column} < ?2 || char(0x10FFFF)))"
        );
        (condition, prefixes)
    }

    /// `(track_id, path)` of every track inside the `root` directory.
    pub async fn tracks_under(&self, root: &str) -> Result<Vec<(i64, String)>, StorageError> {
        let (condition, [first, second]) = Self::inside_directory(root);
        let sql = format!("SELECT id, path FROM tracks WHERE {condition};");
        Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
            .bind(first)
            .bind(second)
            .fetch_all(&self.pool)
            .await?)
    }

    /// Number of tracks inside the `root` directory.
    pub async fn count_tracks_under(&self, root: &str) -> Result<i64, StorageError> {
        let (condition, [first, second]) = Self::inside_directory(root);
        let sql = format!("SELECT COUNT(*) FROM tracks WHERE {condition};");
        Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(first)
            .bind(second)
            .fetch_one(&self.pool)
            .await?)
    }
}
