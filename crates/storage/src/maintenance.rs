//! Checking a copy of the database before it takes the place of the current one.

use crate::schema::{OLDEST_COMPATIBLE_SCHEMA, SCHEMA_VERSION};
use crate::{Database, StorageError};
use domain::DomainError;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, SqliteConnection};
use std::path::Path;

async fn check(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(&mut *conn)
        .await?;
    if version > SCHEMA_VERSION {
        return Err(DomainError::Validation(
            "This copy was made by a newer version of Aura-Lune".to_string(),
        )
        .into());
    }
    let tables: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE type = 'table' AND name IN ('tracks', 'app_settings');",
    )
    .fetch_one(&mut *conn)
    .await?;
    if tables < 2 {
        return Err(
            DomainError::Validation("This file is not an Aura-Lune library".to_string()).into(),
        );
    }
    let state: String = sqlx::query_scalar("PRAGMA quick_check(1);")
        .fetch_one(conn)
        .await?;
    if state != "ok" {
        return Err(DomainError::Validation(format!("This copy is damaged: {state}")).into());
    }
    Ok(())
}

async fn quick_check(path: &Path) -> Result<String, sqlx::Error> {
    let mut conn = SqliteConnectOptions::new()
        .filename(path)
        // Leaves no `-wal` and `-shm` files beside it.
        .immutable(true)
        .read_only(true)
        .connect()
        .await?;
    let state = sqlx::query_scalar("PRAGMA quick_check(1);")
        .fetch_one(&mut conn)
        .await;
    conn.close().await?;
    state
}

/// Whether SQLite failed because of what is in the file.
fn says_damaged(e: &sqlx::Error) -> bool {
    const SQLITE_CORRUPT: i32 = 11;
    const SQLITE_NOTADB: i32 = 26;
    let code = e.as_database_error().and_then(|e| e.code());
    let code = code.and_then(|code| code.parse::<i32>().ok());
    // The lowest byte is the kind of error, the others say more about it.
    matches!(code.map(|c| c & 0xFF), Some(SQLITE_CORRUPT | SQLITE_NOTADB))
}

impl StorageError {
    /// Whether SQLite failed because the database file is damaged, or is no database at all.
    pub fn is_damage(&self) -> bool {
        matches!(self, Self::Sqlx(e) if says_damaged(e))
    }
}

impl Database {
    /// Whether [`Database::open`] would update the library at `path` for this version. `false` when
    /// there is no library yet.
    pub async fn is_outdated(path: &Path) -> Result<bool, StorageError> {
        if !path.exists() {
            return Ok(false);
        }
        let mut conn = SqliteConnectOptions::new().filename(path).connect().await?;
        let outdated = sqlx::query_scalar(
            "SELECT (SELECT user_version FROM pragma_user_version) < ?1
                AND EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'tracks');",
        )
        .bind(SCHEMA_VERSION)
        .fetch_one(&mut conn)
        .await;
        conn.close().await?;
        Ok(outdated?)
    }

    /// Writes a copy of the database at `path`, which nobody has open, to `dest` without updating
    /// it. Fails when it is damaged.
    pub async fn copy_file(path: &Path, dest: &Path) -> Result<(), StorageError> {
        let mut conn = SqliteConnectOptions::new().filename(path).connect().await?;
        let copied = sqlx::query("VACUUM INTO ?1;")
            .bind(dest.to_string_lossy())
            .execute(&mut conn)
            .await;
        conn.close().await?;
        copied?;
        Ok(())
    }

    /// Makes sure that this version can use the database file at `path`. Only reads it.
    pub async fn check_file(path: &Path) -> Result<(), StorageError> {
        let mut conn = SqliteConnectOptions::new()
            .filename(path)
            .read_only(true)
            .connect()
            .await?;
        let result = check(&mut conn).await;
        conn.close().await?;
        result
    }

    /// Whether SQLite finds the database file at `path` damaged. `false` when it cannot tell, for
    /// example because it may not read the file. Nothing may write to the file meanwhile.
    pub async fn is_file_damaged(path: &Path) -> bool {
        match quick_check(path).await {
            Ok(state) => state != "ok",
            Err(e) => says_damaged(&e),
        }
    }

    /// Moves the write-ahead log into the main file.
    pub async fn checkpoint(&self) -> Result<(), StorageError> {
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE);")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Marks the library as one of [`crate::schema::OLDEST_COMPATIBLE_RELEASE`], which would refuse
    /// to go back to copies of a newer one. The next start of this version updates it again.
    pub async fn mark_for_older_release(&self) -> Result<(), StorageError> {
        sqlx::query(AssertSqlSafe(format!(
            "PRAGMA user_version = {OLDEST_COMPATIBLE_SCHEMA};"
        )))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Closes every connection, after which the file is complete without its write-ahead log.
    pub async fn close(&self) {
        self.pool.close().await;
    }
}
