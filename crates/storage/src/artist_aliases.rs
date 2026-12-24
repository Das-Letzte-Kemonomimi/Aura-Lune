//! Artists the listener merged by hand. [`Database::reconcile_library`] applies them.

use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError};
use domain::DomainError;
use domain::album_grouping::{UNKNOWN_ARTIST, is_various_artists};
use domain::artist_credit::artist_match_key;
use domain::artist_directory::{ArtistAlias, ArtistDirectory};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;

/// An artist that was merged into another one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergedArtist {
    pub name: String,
    /// The artist it is listed under now, at the end of a chain of merges.
    pub shown_as: String,
}

/// All merges, oldest first.
pub(crate) async fn load_aliases(
    conn: &mut SqliteConnection,
) -> Result<Vec<ArtistAlias>, StorageError> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT alias_name, target_name FROM artist_aliases ORDER BY created_at, rowid;",
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(alias_name, target_name)| ArtistAlias {
            alias_name,
            target_name,
        })
        .collect())
}

fn refuse(reason: String) -> StorageError {
    DomainError::Validation(reason).into()
}

/// The match key of a real artist; the placeholders stand for many.
fn artist_key(name: &str) -> Result<String, StorageError> {
    let key = artist_match_key(name);
    if key.is_empty() {
        return Err(refuse("An artist needs a name".to_string()));
    }
    if is_various_artists(name) || key == artist_match_key(UNKNOWN_ARTIST) {
        return Err(refuse(format!("\"{name}\" cannot be merged")));
    }
    Ok(key)
}

/// Forgets the merge of an artist, in whichever spelling it was saved.
async fn delete_alias(conn: &mut SqliteConnection, key: &str) -> Result<(), StorageError> {
    for alias in load_aliases(conn).await? {
        if artist_match_key(&alias.alias_name) == key {
            sqlx::query("DELETE FROM artist_aliases WHERE alias_name = ?1;")
                .bind(&alias.alias_name)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

pub(crate) async fn merge_artists_conn(
    conn: &mut SqliteConnection,
    name: &str,
    into: &str,
) -> Result<(), StorageError> {
    let (name, into) = (name.trim(), into.trim());
    let (key, into_key) = (artist_key(name)?, artist_key(into)?);

    let aliases = load_aliases(conn).await?;
    let end = ArtistDirectory::build([], [], &aliases).canonical(into).key;
    if key == into_key || key == end {
        return Err(refuse(format!(
            "\"{name}\" and \"{into}\" are already one artist"
        )));
    }
    delete_alias(conn, &key).await?;
    sqlx::query(
        "INSERT INTO artist_aliases (alias_name, target_name, created_at) VALUES (?1, ?2, ?3);",
    )
    .bind(name)
    .bind(into)
    .bind(unix_now_secs())
    .execute(conn)
    .await?;
    Ok(())
}

impl Database {
    /// Remembers that `name` is the artist `into`, whose name both are shown under from the next
    /// [`Database::reconcile_library`] on. Replaces an earlier merge of `name`.
    pub async fn merge_artists(&self, name: &str, into: &str) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        merge_artists_conn(&mut tx, name, into).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Makes `name` an artist of its own again, from the next regrouping on.
    pub async fn unmerge_artist(&self, name: &str) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        delete_alias(&mut tx, &artist_match_key(name)).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Every merged artist with the one it is shown as, oldest merge first.
    pub async fn list_merged_artists(&self) -> Result<Vec<MergedArtist>, StorageError> {
        let aliases = load_aliases(&mut *self.pool.acquire().await?).await?;
        let directory = ArtistDirectory::build([], [], &aliases);
        Ok(aliases
            .iter()
            .map(|alias| MergedArtist {
                name: alias.alias_name.clone(),
                shown_as: directory.canonical(&alias.alias_name).name,
            })
            .collect())
    }
}
