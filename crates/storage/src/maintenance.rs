//! Checking a copy of the database before it takes the place of the current one.

use crate::schema::SCHEMA_VERSION;
use crate::{Database, StorageError};
use domain::DomainError;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, SqliteConnection};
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

impl Database {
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

    /// Moves the write-ahead log into the main file.
    pub async fn checkpoint(&self) -> Result<(), StorageError> {
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE);")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Closes every connection, after which the file is complete without its write-ahead log.
    pub async fn close(&self) {
        self.pool.close().await;
    }
}
