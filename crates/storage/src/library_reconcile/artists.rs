//! Artist rows, track credits and the artist index.

use super::{ArtistRow, CreditRow, Library};
use crate::{Database, StorageError};
use domain::artist_directory::{ArtistDirectory, DirectoryCredit};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqliteConnection};
use std::collections::{HashMap, HashSet};

/// Rows per multi-row `INSERT` into `track_artists` (4 parameters each).
const CREDIT_INSERT_CHUNK: usize = 200;

/// One canonical artist with the tracks it is credited on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArtistIndexEntry {
    pub id: i64,
    pub name: String,
    /// Tracks where the artist is a primary credit.
    pub primary_track_ids: Vec<i64>,
    /// Tracks where the artist is featured or a voice actor.
    pub other_track_ids: Vec<i64>,
}

/// One artist credited on a track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackArtist {
    pub id: i64,
    pub name: String,
    /// `primary`, `featured` or `voice`.
    pub role: String,
}

struct NamedArtist {
    key: String,
    name: String,
}

/// What has to change in `artists` and `track_artists`.
pub(super) struct ArtistPlan {
    /// Rows that keep their id under another name or key.
    renamed: Vec<(i64, NamedArtist)>,
    added: Vec<NamedArtist>,
    removed: Vec<i64>,
    /// The new credits of every track whose stored ones are wrong; none for some.
    credits: Vec<(i64, Vec<DirectoryCredit>)>,
    /// Id per artist key, without the added ones.
    ids: HashMap<String, i64>,
    pub(super) merged_spellings: usize,
}

impl ArtistPlan {
    pub(super) fn of(library: &Library, directory: &ArtistDirectory) -> Self {
        let ids = existing_ids(&library.artists, directory);
        let rows: HashMap<i64, &ArtistRow> = library.artists.iter().map(|a| (a.id, a)).collect();

        let mut renamed = Vec::new();
        let mut added = Vec::new();
        for (key, name) in directory.artists() {
            let artist = NamedArtist {
                key: key.to_string(),
                name: name.to_string(),
            };
            match ids.get(key) {
                None => added.push(artist),
                Some(id) => {
                    let row = rows[id];
                    if row.name != name || row.match_key.as_deref() != Some(key) {
                        renamed.push((*id, artist));
                    }
                }
            }
        }
        let used: HashSet<i64> = ids.values().copied().collect();
        let removed = rows.into_keys().filter(|id| !used.contains(id)).collect();

        Self {
            renamed,
            added,
            removed,
            credits: changed_credits(library, directory, &ids),
            ids,
            merged_spellings: directory.merged_spellings(),
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.renamed.is_empty()
            && self.added.is_empty()
            && self.removed.is_empty()
            && self.credits.is_empty()
    }

    pub(super) async fn apply(mut self, conn: &mut SqliteConnection) -> Result<(), StorageError> {
        let changed_tracks: Vec<i64> = self.credits.iter().map(|(id, _)| *id).collect();
        sqlx::query(
            "DELETE FROM track_artists WHERE track_id IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(&changed_tracks)?)
        .execute(&mut *conn)
        .await?;
        sqlx::query("DELETE FROM artists WHERE id IN (SELECT value FROM json_each(?1));")
            .bind(serde_json::to_string(&self.removed)?)
            .execute(&mut *conn)
            .await?;

        // Names and keys are unique, and one row may take over what another still holds.
        let renamed_ids: Vec<i64> = self.renamed.iter().map(|(id, _)| *id).collect();
        sqlx::query(
            "UPDATE artists SET name = char(1) || id, match_key = NULL
             WHERE id IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(&renamed_ids)?)
        .execute(&mut *conn)
        .await?;
        for (id, artist) in &self.renamed {
            sqlx::query("UPDATE artists SET name = ?1, match_key = ?2 WHERE id = ?3;")
                .bind(&artist.name)
                .bind(&artist.key)
                .bind(id)
                .execute(&mut *conn)
                .await?;
        }
        for artist in self.added {
            let id: i64 = sqlx::query_scalar(
                "INSERT INTO artists (name, match_key) VALUES (?1, ?2) RETURNING id;",
            )
            .bind(&artist.name)
            .bind(&artist.key)
            .fetch_one(&mut *conn)
            .await?;
            self.ids.insert(artist.key, id);
        }

        let rows: Vec<CreditRow> = self
            .credits
            .iter()
            .flat_map(|(track_id, credits)| credit_rows(*track_id, credits, &self.ids))
            .collect();
        for chunk in rows.chunks(CREDIT_INSERT_CHUNK) {
            let values = vec!["(?, ?, ?, ?)"; chunk.len()].join(", ");
            let sql = format!(
                "INSERT INTO track_artists (track_id, artist_id, role, position) VALUES {values};"
            );
            let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
            for row in chunk {
                query = query
                    .bind(row.track_id)
                    .bind(row.artist_id)
                    .bind(&row.role)
                    .bind(row.position);
            }
            query.execute(&mut *conn).await?;
        }
        Ok(())
    }
}

/// The stored row of each artist: the one with its key, else the one with its name.
fn existing_ids(rows: &[ArtistRow], directory: &ArtistDirectory) -> HashMap<String, i64> {
    let by_key: HashMap<&str, i64> = rows
        .iter()
        .filter_map(|row| Some((row.match_key.as_deref()?, row.id)))
        .collect();
    let by_name: HashMap<&str, i64> = rows.iter().map(|row| (row.name.as_str(), row.id)).collect();

    let mut ids: HashMap<String, i64> = directory
        .artists()
        .filter_map(|(key, _)| Some((key.to_string(), *by_key.get(key)?)))
        .collect();
    let mut used: HashSet<i64> = ids.values().copied().collect();
    for (key, name) in directory.artists() {
        if ids.contains_key(key) {
            continue;
        }
        if let Some(&id) = by_name.get(name)
            && used.insert(id)
        {
            ids.insert(key.to_string(), id);
        }
    }
    ids
}

/// The rows of one track's credits. A credit whose artist has no id yet is left out.
fn credit_rows<'a>(
    track_id: i64,
    credits: &'a [DirectoryCredit],
    ids: &'a HashMap<String, i64>,
) -> impl Iterator<Item = CreditRow> + 'a {
    credits
        .iter()
        .enumerate()
        .filter_map(move |(position, credit)| {
            Some(CreditRow {
                track_id,
                artist_id: *ids.get(&credit.key)?,
                role: credit.role.as_str().to_string(),
                position: position as i64,
            })
        })
}

/// The tracks whose stored credits are not the ones their tag gives.
fn changed_credits(
    library: &Library,
    directory: &ArtistDirectory,
    ids: &HashMap<String, i64>,
) -> Vec<(i64, Vec<DirectoryCredit>)> {
    let mut stored: HashMap<i64, Vec<&CreditRow>> = HashMap::new();
    for row in &library.credits {
        stored.entry(row.track_id).or_default().push(row);
    }
    let mut by_tag: HashMap<&str, Vec<DirectoryCredit>> = HashMap::new();
    let mut changed = Vec::new();
    for track in &library.tracks {
        let credits = by_tag
            .entry(&track.artist)
            .or_insert_with(|| directory.credits(&track.artist));
        let stored = stored.get(&track.id).map_or(&[][..], Vec::as_slice);
        let is_right = stored.len() == credits.len()
            && credit_rows(track.id, credits, ids).eq(stored.iter().copied());
        if !is_right {
            changed.push((track.id, credits.clone()));
        }
    }
    changed
}

impl PartialEq<&CreditRow> for CreditRow {
    fn eq(&self, other: &&CreditRow) -> bool {
        self == *other
    }
}

impl Database {
    /// Canonical artists with their primary and other (featured / voice) tracks, by name.
    pub async fn artist_index(&self) -> Result<Vec<ArtistIndexEntry>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT ar.id, ar.name,
                   GROUP_CONCAT(CASE WHEN ta.role = 'primary' THEN ta.track_id END) AS primary_ids,
                   GROUP_CONCAT(CASE WHEN ta.role != 'primary' THEN ta.track_id END) AS other_ids
            FROM artists ar
            JOIN track_artists ta ON ta.artist_id = ar.id
            GROUP BY ar.id
            ORDER BY ar.name COLLATE NOCASE, ar.id;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        let parse = |v: Option<String>| -> Vec<i64> {
            let mut ids: Vec<i64> = v
                .unwrap_or_default()
                .split(',')
                .filter_map(|s| s.trim().parse().ok())
                .collect();
            ids.sort_unstable();
            ids.dedup();
            ids
        };
        Ok(rows
            .into_iter()
            .map(|r| ArtistIndexEntry {
                id: r.get("id"),
                name: r.get("name"),
                primary_track_ids: parse(r.get("primary_ids")),
                other_track_ids: parse(r.get("other_ids")),
            })
            .collect())
    }

    /// The credits of each track, in the order its tag names them. Tracks without any are left out.
    pub async fn list_track_artists(
        &self,
        track_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<TrackArtist>>, StorageError> {
        let rows: Vec<(i64, i64, String, String)> = sqlx::query_as(
            r#"
            SELECT ta.track_id, ar.id, ar.name, ta.role
            FROM track_artists ta
            JOIN artists ar ON ar.id = ta.artist_id
            WHERE ta.track_id IN (SELECT value FROM json_each(?1))
            ORDER BY ta.track_id, ta.position;
            "#,
        )
        .bind(serde_json::to_string(track_ids)?)
        .fetch_all(&self.pool)
        .await?;
        let mut credits: HashMap<i64, Vec<TrackArtist>> = HashMap::new();
        for (track_id, id, name, role) in rows {
            let artist = TrackArtist { id, name, role };
            credits.entry(track_id).or_default().push(artist);
        }
        Ok(credits)
    }
}
