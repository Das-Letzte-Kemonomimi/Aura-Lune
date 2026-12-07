//! Album and artist reconciliation: regroups albums split per singer and unifies artist credits.
//!
//! Both passes read the whole library, decide with the pure rules in `domain`
//! (`album_grouping`, `artist_credit`) and write only what changed, in one transaction each.

use crate::{Database, StorageError};
use domain::album_grouping::{
    album_dir_key, album_title_key, primary_artist_entry, resolve_album_artist,
};
use domain::artist_credit::{
    artist_match_key, parse_artist_credits, pick_display_name, primary_artist_name,
};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqliteConnection};
use std::collections::{BTreeMap, HashMap, HashSet};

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

struct AlbumTrackRow {
    id: i64,
    path: String,
    album_id: i64,
    album_title: String,
    album_artist: Option<String>,
    album_artist_tag: Option<String>,
    is_compilation: bool,
    artist: String,
}

#[derive(Clone)]
struct AlbumMeta {
    id: i64,
    year: Option<i64>,
    cover_path: Option<String>,
    remote_cover_url: Option<String>,
    release_mbid: Option<String>,
}

fn non_empty(v: &Option<String>) -> Option<String> {
    v.as_ref().filter(|s| !s.trim().is_empty()).cloned()
}

impl Database {
    /// Regroups albums by `(title, resolved album artist)`, where the album artist is decided per
    /// album folder (or per explicit `ALBUMARTIST`). Returns the number of albums whose tracks
    /// changed album or album artist.
    pub async fn reconcile_albums(&self) -> Result<usize, StorageError> {
        let mut tx = self.pool.begin().await?;
        let rows = sqlx::query(
            r#"
            SELECT t.id, t.path, t.album_id, a.title AS album_title, t.album_artist,
                   t.album_artist_tag, t.is_compilation, t.artist
            FROM tracks t JOIN albums a ON a.id = t.album_id
            ORDER BY t.id;
            "#,
        )
        .fetch_all(&mut *tx)
        .await?;
        let tracks: Vec<AlbumTrackRow> = rows
            .into_iter()
            .map(|r| AlbumTrackRow {
                id: r.get("id"),
                path: r.get("path"),
                album_id: r.get("album_id"),
                album_title: r.get("album_title"),
                album_artist: r.get("album_artist"),
                album_artist_tag: r.get("album_artist_tag"),
                is_compilation: r.get::<i64, _>("is_compilation") != 0,
                artist: r.get("artist"),
            })
            .collect();

        let albums: HashMap<i64, AlbumMeta> =
            sqlx::query("SELECT id, year, cover_path, remote_cover_url, release_mbid FROM albums;")
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .map(|r| {
                    let meta = AlbumMeta {
                        id: r.get("id"),
                        year: r.get("year"),
                        cover_path: r.get("cover_path"),
                        remote_cover_url: r.get("remote_cover_url"),
                        release_mbid: r.get("release_mbid"),
                    };
                    (meta.id, meta)
                })
                .collect();

        // Canonical display title per normalized title key, across the whole library.
        let mut title_variants: HashMap<String, Vec<&str>> = HashMap::new();
        for t in &tracks {
            title_variants
                .entry(album_title_key(&t.album_title))
                .or_default()
                .push(t.album_title.as_str());
        }
        let canonical_titles: HashMap<&String, &str> = title_variants
            .iter()
            .map(|(key, variants)| (key, pick_display_name(variants.iter().map(|v| (*v, 1)))))
            .collect();

        // Group by (title key, explicit album artist key | album folder). BTreeMap: stable order.
        let mut groups: BTreeMap<(String, String), Vec<&AlbumTrackRow>> = BTreeMap::new();
        for t in &tracks {
            let scope = match non_empty(&t.album_artist_tag) {
                Some(tag) => format!("tag:{}", artist_match_key(&tag)),
                None => format!("dir:{}", album_dir_key(&t.path)),
            };
            groups
                .entry((album_title_key(&t.album_title), scope))
                .or_default()
                .push(t);
        }

        let mut changed_albums = 0usize;
        let mut old_album_ids: HashSet<i64> = HashSet::new();
        for ((title_key, _), members) in &groups {
            let title = canonical_titles
                .get(title_key)
                .copied()
                .unwrap_or(members[0].album_title.as_str());
            let explicit: Vec<Option<&str>> = members
                .iter()
                .map(|t| t.album_artist_tag.as_deref())
                .collect();
            let compilation = members.iter().any(|t| t.is_compilation);
            let primaries: Vec<(String, String)> = members
                .iter()
                .map(|t| primary_artist_entry(&primary_artist_name(&t.artist)))
                .collect();
            let album_artist = resolve_album_artist(&explicit, compilation, &primaries);

            // Old albums of the group: the one with a cover first, then the lowest id.
            let mut sources: Vec<&AlbumMeta> = members
                .iter()
                .map(|t| t.album_id)
                .collect::<HashSet<_>>()
                .iter()
                .filter_map(|id| albums.get(id))
                .collect();
            sources.sort_by_key(|a| (non_empty(&a.cover_path).is_none(), a.id));
            let target_id =
                Self::upsert_reconciled_album_conn(&mut tx, title, &album_artist, &sources).await?;

            let moved: Vec<i64> = members
                .iter()
                .filter(|t| {
                    t.album_id != target_id || t.album_artist.as_deref() != Some(&album_artist)
                })
                .map(|t| t.id)
                .collect();
            if moved.is_empty() {
                continue;
            }
            changed_albums += 1;
            for id in &moved {
                sqlx::query("UPDATE tracks SET album_id = ?1, album_artist = ?2 WHERE id = ?3;")
                    .bind(target_id)
                    .bind(&album_artist)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
            for source in &sources {
                if source.id == target_id {
                    continue;
                }
                old_album_ids.insert(source.id);
                // Keep a cover lookup record (cooldown) when the target has none yet.
                sqlx::query(
                    "UPDATE OR IGNORE cover_lookup_attempts SET album_id = ?1 WHERE album_id = ?2;",
                )
                .bind(target_id)
                .bind(source.id)
                .execute(&mut *tx)
                .await?;
            }
        }

        for album_id in old_album_ids {
            Self::prune_empty_album_conn(&mut tx, album_id).await?;
        }
        tx.commit().await?;
        Ok(changed_albums)
    }

    /// Finds or creates the `(title, album_artist)` album and fills its empty metadata from the
    /// group's old album rows.
    async fn upsert_reconciled_album_conn(
        conn: &mut SqliteConnection,
        title: &str,
        album_artist: &str,
        sources: &[&AlbumMeta],
    ) -> Result<i64, StorageError> {
        let year = sources.iter().find_map(|a| a.year);
        let cover = sources.iter().find_map(|a| non_empty(&a.cover_path));
        let remote = sources.iter().find_map(|a| non_empty(&a.remote_cover_url));
        let mbid = sources.iter().find_map(|a| non_empty(&a.release_mbid));
        let id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO albums (title, album_artist, year, cover_path, remote_cover_url, release_mbid)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(title, album_artist) DO UPDATE SET
                year = COALESCE(albums.year, excluded.year),
                cover_path = COALESCE(NULLIF(albums.cover_path, ''), excluded.cover_path),
                remote_cover_url = COALESCE(NULLIF(albums.remote_cover_url, ''), excluded.remote_cover_url),
                release_mbid = COALESCE(NULLIF(albums.release_mbid, ''), excluded.release_mbid)
            RETURNING id;
            "#,
        )
        .bind(title)
        .bind(album_artist)
        .bind(year)
        .bind(cover)
        .bind(remote)
        .bind(mbid)
        .fetch_one(conn)
        .await?;
        Ok(id)
    }

    /// Parses every track's artist tag into credits, gives every spelling-insensitive artist one
    /// `artists` row and rewrites `track_artists`. Returns how many spelling variants were merged
    /// into another artist.
    pub async fn reconcile_artists(&self) -> Result<usize, StorageError> {
        let mut tx = self.pool.begin().await?;
        let tracks: Vec<(i64, String)> = sqlx::query_as("SELECT id, artist FROM tracks;")
            .fetch_all(&mut *tx)
            .await?;

        // (track_id, key, role, position) and the spelling counts per key.
        let mut credits: Vec<(i64, String, &'static str, i64)> = Vec::new();
        let mut variants: HashMap<String, HashMap<String, usize>> = HashMap::new();
        for (track_id, raw) in &tracks {
            for (position, credit) in parse_artist_credits(raw).into_iter().enumerate() {
                let key = artist_match_key(&credit.name);
                *variants
                    .entry(key.clone())
                    .or_default()
                    .entry(credit.name)
                    .or_default() += 1;
                credits.push((*track_id, key, credit.role.as_str(), position as i64));
            }
        }
        let merged_variants: usize = variants.values().map(|v| v.len() - 1).sum();

        let existing = sqlx::query("SELECT id, name, match_key FROM artists;")
            .fetch_all(&mut *tx)
            .await?;
        let mut by_key: HashMap<String, i64> = HashMap::new();
        let mut by_name: HashMap<String, (i64, Option<String>)> = HashMap::new();
        for r in existing {
            let id: i64 = r.get("id");
            let key: Option<String> = r.get("match_key");
            if let Some(k) = &key {
                by_key.insert(k.clone(), id);
            }
            by_name.insert(r.get("name"), (id, key));
        }

        let mut artist_ids: HashMap<String, i64> = HashMap::new();
        let mut keys: Vec<&String> = variants.keys().collect();
        keys.sort();
        for key in keys {
            let names = &variants[key];
            let display = pick_display_name(names.iter().map(|(n, c)| (n.as_str(), *c)));
            let id = Self::upsert_canonical_artist_conn(
                &mut tx,
                key,
                display,
                &mut by_key,
                &mut by_name,
            )
            .await?;
            artist_ids.insert(key.clone(), id);
        }

        sqlx::query("DELETE FROM track_artists;")
            .execute(&mut *tx)
            .await?;
        for chunk in credits.chunks(CREDIT_INSERT_CHUNK) {
            let values = std::iter::repeat_n("(?, ?, ?, ?)", chunk.len())
                .collect::<Vec<_>>()
                .join(", ");
            let sql = format!(
                "INSERT OR IGNORE INTO track_artists (track_id, artist_id, role, position) VALUES {values};"
            );
            let mut q = sqlx::query(&sql);
            for (track_id, key, role, position) in chunk {
                q = q
                    .bind(*track_id)
                    .bind(artist_ids[key])
                    .bind(*role)
                    .bind(*position);
            }
            q.execute(&mut *tx).await?;
        }
        sqlx::query(
            "DELETE FROM artists WHERE NOT EXISTS (SELECT 1 FROM track_artists ta WHERE ta.artist_id = artists.id);",
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(merged_variants)
    }

    /// The `artists` row for `key`, renamed to `display` when needed. A row that holds `display`
    /// under another (or no) key is taken over, so the unique `name` never clashes.
    async fn upsert_canonical_artist_conn(
        conn: &mut SqliteConnection,
        key: &str,
        display: &str,
        by_key: &mut HashMap<String, i64>,
        by_name: &mut HashMap<String, (i64, Option<String>)>,
    ) -> Result<i64, StorageError> {
        let name_holder = by_name.get(display).cloned();
        if let Some(&id) = by_key.get(key) {
            if let Some((holder_id, holder_key)) = name_holder.filter(|(hid, _)| *hid != id) {
                sqlx::query("DELETE FROM artists WHERE id = ?1;")
                    .bind(holder_id)
                    .execute(&mut *conn)
                    .await?;
                by_name.remove(display);
                if let Some(hk) = holder_key {
                    by_key.remove(&hk);
                }
            }
            sqlx::query("UPDATE artists SET name = ?1 WHERE id = ?2 AND name != ?1;")
                .bind(display)
                .bind(id)
                .execute(&mut *conn)
                .await?;
            by_name.retain(|_, (nid, _)| *nid != id);
            by_name.insert(display.to_string(), (id, Some(key.to_string())));
            return Ok(id);
        }
        if let Some((id, old_key)) = name_holder {
            if let Some(old) = old_key {
                by_key.remove(&old);
            }
            sqlx::query("UPDATE artists SET match_key = ?1 WHERE id = ?2;")
                .bind(key)
                .bind(id)
                .execute(&mut *conn)
                .await?;
            by_key.insert(key.to_string(), id);
            by_name.insert(display.to_string(), (id, Some(key.to_string())));
            return Ok(id);
        }
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO artists (name, match_key) VALUES (?1, ?2) RETURNING id;",
        )
        .bind(display)
        .bind(key)
        .fetch_one(&mut *conn)
        .await?;
        by_key.insert(key.to_string(), id);
        by_name.insert(display.to_string(), (id, Some(key.to_string())));
        Ok(id)
    }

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
}
