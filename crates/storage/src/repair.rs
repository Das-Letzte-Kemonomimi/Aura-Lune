//! Looking for damage in the open database, and mending what can be mended.

use crate::schema_v23::create_search_index;
use crate::{Database, StorageError};
use serde::Serialize;
use sqlx::SqliteConnection;

/// What a check of the database found.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct DatabaseReport {
    /// Damage in the file or its indexes, in SQLite's words; at most ten.
    pub damage: Vec<String>,
    /// Rows that belong to a song, playlist or album that is no longer there.
    pub loose_rows: i64,
    /// Whether the search finds every song, and only songs of the library.
    pub search_ok: bool,
}

impl DatabaseReport {
    pub fn is_ok(&self) -> bool {
        self.damage.is_empty() && self.loose_rows == 0 && self.search_ok
    }
}

/// A reference that points to nothing: `child`.`from` names a missing `parent`.`to`.
#[derive(Debug, sqlx::FromRow)]
struct BrokenLink {
    child: String,
    parent: String,
    from: String,
    to: String,
}

/// Quotes a name that the schema itself gave.
fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

async fn mend_links(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let broken: Vec<BrokenLink> = sqlx::query_as(
        r#"SELECT DISTINCT v."table" AS child, v.parent AS parent, k."from" AS "from", k."to" AS "to"
           FROM pragma_foreign_key_check AS v
           JOIN pragma_foreign_key_list(v."table") AS k ON k.id = v.fkid
           WHERE k."to" IS NOT NULL;"#,
    )
    .fetch_all(&mut *conn)
    .await?;
    for link in broken {
        let [child, parent, from, to] =
            [&link.child, &link.parent, &link.from, &link.to].map(|name| quoted(name));
        let lost = format!("{from} IS NOT NULL AND {from} NOT IN (SELECT {to} FROM {parent})");
        // A song without its album is still a song. The old time makes the next scan read its tags
        // again, which finds the album.
        let mend = if link.child == "tracks" {
            format!("UPDATE {child} SET {from} = NULL, modified_time = 0 WHERE {lost};")
        } else {
            format!("DELETE FROM {child} WHERE {lost};")
        };
        sqlx::query(sqlx::AssertSqlSafe(mend))
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

impl Database {
    async fn search_index_is_complete(&self) -> Result<bool, StorageError> {
        sqlx::query("INSERT INTO tracks_fts (tracks_fts) VALUES ('integrity-check');")
            .execute(&self.pool)
            .await?;
        let differs: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT id FROM tracks EXCEPT SELECT id FROM tracks_fts_docsize)
                 OR EXISTS (SELECT id FROM tracks_fts_docsize EXCEPT SELECT id FROM tracks);",
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(!differs)
    }

    async fn find_damage(&self) -> Result<(Vec<String>, i64), StorageError> {
        // Unlike `quick_check`, this compares the indexes with their tables, which a repair can fix.
        let rows: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check(10);")
            .fetch_all(&self.pool)
            .await?;
        let loose_rows = sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check;")
            .fetch_one(&self.pool)
            .await?;
        Ok((
            rows.into_iter().filter(|row| row != "ok").collect(),
            loose_rows,
        ))
    }

    /// Checks the whole database, which takes a while for a large one. A file too damaged to be
    /// read is part of the report, not an error.
    pub async fn inspect(&self) -> DatabaseReport {
        let search_ok = self.search_index_is_complete().await.unwrap_or(false);
        match self.find_damage().await {
            Ok((damage, loose_rows)) => DatabaseReport {
                damage,
                loose_rows,
                search_ok,
            },
            Err(e) => DatabaseReport {
                damage: vec![e.to_string()],
                loose_rows: 0,
                search_ok,
            },
        }
    }

    /// Builds the indexes and the search anew, removes rows that belong to nothing, regroups the
    /// library and writes the file afresh. Fails when the tables themselves are damaged.
    pub async fn repair(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        // First, because the other steps read through the indexes.
        sqlx::query("REINDEX;").execute(&mut *tx).await?;
        mend_links(&mut tx).await?;
        create_search_index(&mut tx).await?;
        tx.commit().await?;
        self.reconcile_library().await?;
        sqlx::query("VACUUM;").execute(&self.pool).await?;
        Ok(())
    }
}
