//! Migration v21: strip Windows extended-length verbatim prefixes (`\\?\`, `\\?\UNC\`)
//! from stored library paths and scan roots.

use crate::{Database, StorageError};
use sqlx::Row;

impl Database {
    /// Migration v21: normalizes stored Windows verbatim paths (`\\?\C:\...` → `C:\...`,
    /// `\\?\UNC\server\share` → `\\server\share`) in `tracks.path`, `track_path_aliases.path`,
    /// `albums.cover_path`, and `app_settings` (`library.scanRoots`).
    ///
    /// Safe and idempotent: duplicate collisions on unique path keys are skipped rather than
    /// aborting the migration.
    pub(crate) async fn migrate_v21(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;

        // 1. tracks.path (UNIQUE)
        let track_rows = sqlx::query(r"SELECT id, path FROM tracks WHERE path LIKE '\\?\%';")
            .fetch_all(&mut *tx)
            .await?;
        for row in track_rows {
            let id: i64 = row.get("id");
            let raw: String = row.get("path");
            let clean = domain::paths::strip_verbatim_prefix_str(&raw);
            if clean == raw {
                continue;
            }
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tracks WHERE path = ?1);")
                    .bind(clean.as_ref())
                    .fetch_one(&mut *tx)
                    .await?;
            if exists {
                // Keep the already-normalized row intact; skip collision safely.
                continue;
            }
            sqlx::query("UPDATE tracks SET path = ?1 WHERE id = ?2;")
                .bind(clean.as_ref())
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }

        // 2. track_path_aliases.path (PRIMARY KEY)
        let alias_rows = sqlx::query(
            r"SELECT path, track_id, merged_at FROM track_path_aliases WHERE path LIKE '\\?\%';",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in alias_rows {
            let raw: String = row.get("path");
            let track_id: i64 = row.get("track_id");
            let merged_at: i64 = row.get("merged_at");
            let clean = domain::paths::strip_verbatim_prefix_str(&raw);
            if clean == raw {
                continue;
            }
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM track_path_aliases WHERE path = ?1);",
            )
            .bind(clean.as_ref())
            .fetch_one(&mut *tx)
            .await?;
            sqlx::query("DELETE FROM track_path_aliases WHERE path = ?1;")
                .bind(&raw)
                .execute(&mut *tx)
                .await?;
            if !exists {
                sqlx::query(
                    "INSERT OR IGNORE INTO track_path_aliases (path, track_id, merged_at) VALUES (?1, ?2, ?3);",
                )
                .bind(clean.as_ref())
                .bind(track_id)
                .bind(merged_at)
                .execute(&mut *tx)
                .await?;
            }
        }

        // 3. albums.cover_path
        let cover_rows =
            sqlx::query(r"SELECT id, cover_path FROM albums WHERE cover_path LIKE '\\?\%';")
                .fetch_all(&mut *tx)
                .await?;
        for row in cover_rows {
            let id: i64 = row.get("id");
            let raw: String = row.get("cover_path");
            let clean = domain::paths::strip_verbatim_prefix_str(&raw);
            if clean == raw {
                continue;
            }
            sqlx::query("UPDATE albums SET cover_path = ?1 WHERE id = ?2;")
                .bind(clean.as_ref())
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }

        // 4. app_settings: library.scanRoots (JSON array of folder strings)
        let raw_roots: Option<String> =
            sqlx::query_scalar("SELECT value FROM app_settings WHERE key = ?1 LIMIT 1;")
                .bind("library.scanRoots")
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(json) = raw_roots {
            if let Ok(roots) = serde_json::from_str::<Vec<String>>(&json) {
                let mut normalized = Vec::with_capacity(roots.len());
                let mut changed = false;
                for root in roots {
                    let clean = domain::paths::strip_verbatim_prefix_str(&root).into_owned();
                    if clean != root {
                        changed = true;
                    }
                    let already_present = normalized.iter().any(|existing: &String| {
                        if domain::paths::is_windows_path(existing)
                            || domain::paths::is_windows_path(&clean)
                        {
                            existing
                                .replace('/', "\\")
                                .eq_ignore_ascii_case(&clean.replace('/', "\\"))
                        } else {
                            existing == &clean
                        }
                    });
                    if already_present {
                        changed = true;
                    } else {
                        normalized.push(clean);
                    }
                }
                if changed {
                    if let Ok(encoded) = serde_json::to_string(&normalized) {
                        sqlx::query("UPDATE app_settings SET value = ?1 WHERE key = ?2;")
                            .bind(&encoded)
                            .bind("library.scanRoots")
                            .execute(&mut *tx)
                            .await?;
                    }
                }
            }
        }

        sqlx::query("PRAGMA user_version = 21;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
