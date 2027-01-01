//! Looking for damage in the open database, and mending what can be mended.

use crate::schema_v23::create_search_index;
use crate::{Database, StorageError};
use serde::Serialize;
use sqlx::{Connection, SqliteConnection};
use tracing::warn;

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

/// Whether pages of the file are damaged, and not only the content of an index.
async fn has_damaged_pages(conn: &mut SqliteConnection) -> bool {
    let state = sqlx::query_scalar::<_, String>("PRAGMA quick_check(1);")
        .fetch_one(conn)
        .await;
    !matches!(state.as_deref(), Ok("ok"))
}

/// Gives every index an empty page of its own to start from, and forgets the search and the query
/// statistics. `REINDEX` and `DROP` would read the old pages, which fails when they are damaged;
/// this way nothing refers to them any more, and `VACUUM` leaves them out.
async fn leave_old_index_pages(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    // Also the indexes SQLite makes for UNIQUE, which cannot be dropped.
    let indexes: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_schema
         WHERE type = 'index' AND rootpage > 0 AND tbl_name NOT GLOB 'tracks_fts*';",
    )
    .fetch_all(&mut *conn)
    .await?;
    sqlx::query("CREATE TABLE repair_pages (x);")
        .execute(&mut *conn)
        .await?;
    for n in 0..indexes.len() {
        let create = format!("CREATE INDEX repair_page_{n} ON repair_pages (x);");
        sqlx::query(sqlx::AssertSqlSafe(create))
            .execute(&mut *conn)
            .await?;
    }

    sqlx::query("PRAGMA writable_schema = ON;")
        .execute(&mut *conn)
        .await?;
    for (n, index) in indexes.iter().enumerate() {
        sqlx::query(
            "UPDATE sqlite_schema
             SET rootpage = (SELECT rootpage FROM sqlite_schema WHERE name = ?1)
             WHERE type = 'index' AND name = ?2;",
        )
        .bind(format!("repair_page_{n}"))
        .bind(index)
        .execute(&mut *conn)
        .await?;
    }
    // The triggers of the search are called `tracks_fts_…` as well.
    sqlx::query(
        "DELETE FROM sqlite_schema
         WHERE name GLOB 'repair_page_*' OR name GLOB 'sqlite_stat[0-9]'
            OR name GLOB 'tracks_fts*' OR tbl_name GLOB 'tracks_fts*';",
    )
    .execute(&mut *conn)
    .await?;
    // Reads the changed schema.
    sqlx::query("PRAGMA writable_schema = RESET;")
        .execute(&mut *conn)
        .await?;
    sqlx::query("DROP TABLE repair_pages;")
        .execute(conn)
        .await?;
    Ok(())
}

/// Fails when a table is damaged, which nothing can make anew.
async fn ensure_tables_are_whole(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    let tables: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_schema WHERE type = 'table' AND rootpage > 0;")
            .fetch_all(&mut *conn)
            .await?;
    for table in tables {
        let check = format!("PRAGMA quick_check({});", quoted(&table));
        let state: String = sqlx::query_scalar(sqlx::AssertSqlSafe(check))
            .fetch_one(&mut *conn)
            .await?;
        if state != "ok" {
            return Err(StorageError::invalid(format!(
                "The table {table} is damaged: {state}"
            )));
        }
    }
    Ok(())
}

/// The part of a repair that is done as a whole or not at all.
async fn mend(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    // Outside the transaction, which can do nothing more once this check has failed in it.
    let damaged_pages = has_damaged_pages(conn).await;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;
    if damaged_pages {
        warn!("Pages of the database are damaged; building its indexes on new ones");
        leave_old_index_pages(&mut tx).await?;
    }
    // First, because the other steps read through the indexes.
    sqlx::query("REINDEX;").execute(&mut *tx).await?;
    if damaged_pages {
        ensure_tables_are_whole(&mut tx).await?;
    }
    mend_links(&mut tx).await?;
    create_search_index(&mut tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Builds the indexes and the search on new pages, in a database of this or an older version.
/// Changes nothing when a table is damaged.
async fn build_on_new_pages(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    // The answer is known, but SQLite also reads the query statistics now. If they are damaged,
    // that fails once, and it must not be in the transaction.
    has_damaged_pages(conn).await;
    let mut tx = conn.begin_with("BEGIN IMMEDIATE").await?;
    // Versions before the search was added get it from their migration.
    let has_search: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'tracks_fts');",
    )
    .fetch_one(&mut *tx)
    .await?;
    leave_old_index_pages(&mut tx).await?;
    sqlx::query("REINDEX;").execute(&mut *tx).await?;
    ensure_tables_are_whole(&mut tx).await?;
    if has_search {
        create_search_index(&mut tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Puts `conn` right after [`leave_old_index_pages`], before it goes back to the others: it must
/// not keep a schema that was undone or the right to edit it.
async fn forget_schema(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("PRAGMA writable_schema = RESET;")
        .execute(conn)
        .await?;
    Ok(())
}

impl Database {
    /// Builds the indexes anew without reading the old ones, and writes the file afresh.
    async fn rebuild_indexes(&self) -> Result<(), StorageError> {
        let mut conn = self.pool.acquire().await?;
        let rebuilt = build_on_new_pages(&mut conn).await;
        forget_schema(&mut conn).await?;
        drop(conn);
        rebuilt?;
        // Only leaves the damaged pages out of the file, which nothing refers to any more.
        if let Err(e) = sqlx::query("VACUUM;").execute(&self.pool).await {
            warn!("Could not write the database file afresh: {e}");
        }
        Ok(())
    }

    /// Brings the tables up to date. When damage stops that, builds the indexes anew and tries
    /// once more, because the listener cannot reach the repair in the settings yet.
    pub(crate) async fn migrate_or_mend(&self) -> Result<(), StorageError> {
        let Err(e) = self.run_migrations().await else {
            return Ok(());
        };
        if !e.is_damage() {
            return Err(e);
        }
        warn!("The database is damaged: {e}; building its indexes anew");
        if let Err(reason) = self.rebuild_indexes().await {
            warn!("That did not help: {reason}");
            return Err(e);
        }
        self.run_migrations().await
    }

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
    /// library and writes the file afresh. Fails, and changes nothing, when the tables themselves
    /// are damaged.
    pub async fn repair(&self) -> Result<(), StorageError> {
        let mut conn = self.pool.acquire().await?;
        let mended = mend(&mut conn).await;
        forget_schema(&mut conn).await?;
        drop(conn);
        mended?;
        self.reconcile_library().await?;
        sqlx::query("VACUUM;").execute(&self.pool).await?;
        Ok(())
    }
}
