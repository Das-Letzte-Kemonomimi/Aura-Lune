//! Migration v21: strip Windows extended-length verbatim prefixes (`\\?\`, `\\?\UNC\`)
//! from stored library paths and scan roots.

use crate::{Database, StorageError};
use domain::paths::{is_windows_path, strip_verbatim_prefix_str};
use sqlx::SqliteConnection;

impl Database {
    /// Migration v21: normalizes stored Windows verbatim paths (`\\?\C:\...` → `C:\...`,
    /// `\\?\UNC\server\share` → `\\server\share`) in `tracks.path`, `track_path_aliases.path`,
    /// `albums.cover_path`, and `app_settings` (`library.scanRoots`).
    ///
    /// Safe and idempotent: duplicate collisions on unique path keys are skipped rather than
    /// aborting the migration.
    pub(crate) async fn migrate_v21(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        strip_tracks(&mut tx).await?;
        strip_aliases(&mut tx).await?;
        strip_covers(&mut tx).await?;
        strip_scan_roots(&mut tx).await?;
        sqlx::query("PRAGMA user_version = 21;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// `raw` without its verbatim prefix; `None` when it has none.
fn stripped(raw: &str) -> Option<String> {
    let clean = strip_verbatim_prefix_str(raw);
    (clean != raw).then(|| clean.into_owned())
}

/// `tracks.path` is unique: an already normalized row of the same path stays, and so does this one.
async fn strip_tracks(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let rows: Vec<(i64, String)> =
        sqlx::query_as(r"SELECT id, path FROM tracks WHERE path LIKE '\\?\%';")
            .fetch_all(&mut *conn)
            .await?;
    for (id, raw) in rows {
        let Some(clean) = stripped(&raw) else {
            continue;
        };
        sqlx::query(
            "UPDATE tracks SET path = ?1
             WHERE id = ?2 AND NOT EXISTS (SELECT 1 FROM tracks WHERE path = ?1);",
        )
        .bind(clean)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// `track_path_aliases.path` is the primary key: an already normalized alias wins.
async fn strip_aliases(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let rows: Vec<String> =
        sqlx::query_scalar(r"SELECT path FROM track_path_aliases WHERE path LIKE '\\?\%';")
            .fetch_all(&mut *conn)
            .await?;
    for raw in rows {
        let Some(clean) = stripped(&raw) else {
            continue;
        };
        sqlx::query("UPDATE OR IGNORE track_path_aliases SET path = ?1 WHERE path = ?2;")
            .bind(clean)
            .bind(&raw)
            .execute(&mut *conn)
            .await?;
        sqlx::query("DELETE FROM track_path_aliases WHERE path = ?1;")
            .bind(&raw)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

async fn strip_covers(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let rows: Vec<(i64, String)> =
        sqlx::query_as(r"SELECT id, cover_path FROM albums WHERE cover_path LIKE '\\?\%';")
            .fetch_all(&mut *conn)
            .await?;
    for (id, raw) in rows {
        let Some(clean) = stripped(&raw) else {
            continue;
        };
        sqlx::query("UPDATE albums SET cover_path = ?1 WHERE id = ?2;")
            .bind(clean)
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// The scan roots are a JSON array of folders in `app_settings`; each is kept once.
async fn strip_scan_roots(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let stored: Option<String> =
        sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'library.scanRoots';")
            .fetch_optional(&mut *conn)
            .await?;
    let Some(roots) = stored.and_then(|json| serde_json::from_str::<Vec<String>>(&json).ok())
    else {
        return Ok(());
    };
    let mut kept: Vec<String> = Vec::with_capacity(roots.len());
    for root in &roots {
        let clean = strip_verbatim_prefix_str(root);
        if !kept.iter().any(|kept| is_same_folder(kept, &clean)) {
            kept.push(clean.into_owned());
        }
    }
    if kept != roots {
        sqlx::query("UPDATE app_settings SET value = ?1 WHERE key = 'library.scanRoots';")
            .bind(serde_json::to_string(&kept)?)
            .execute(conn)
            .await?;
    }
    Ok(())
}

fn is_same_folder(a: &str, b: &str) -> bool {
    if is_windows_path(a) || is_windows_path(b) {
        a.replace('/', "\\")
            .eq_ignore_ascii_case(&b.replace('/', "\\"))
    } else {
        a == b
    }
}
