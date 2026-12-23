//! Groups tracks into albums by their tags.

use super::*;

struct AlbumTrackRow {
    pub(super) id: i64,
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
    pub(super) id: i64,
    title: String,
    album_artist: String,
    year: Option<i64>,
    cover_path: Option<String>,
    remote_cover_url: Option<String>,
    release_mbid: Option<String>,
}

struct AlbumGroupDiff {
    title: String,
    album_artist: String,
    year: Option<i64>,
    cover: Option<String>,
    remote: Option<String>,
    mbid: Option<String>,
    moved_track_ids: Vec<i64>,
    source_ids: Vec<i64>,
}

fn non_empty(v: &Option<String>) -> Option<String> {
    v.as_ref().filter(|s| !s.trim().is_empty()).cloned()
}

fn compute_album_diffs(
    tracks: Vec<AlbumTrackRow>,
    albums: HashMap<i64, AlbumMeta>,
) -> Vec<AlbumGroupDiff> {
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

    let mut diffs = Vec::new();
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

        // Fast skip: group already points to a single canonical album row with matching fields.
        if sources.len() == 1
            && sources[0].title == title
            && sources[0].album_artist == album_artist
            && members.iter().all(|t| {
                t.album_id == sources[0].id && t.album_artist.as_deref() == Some(&album_artist)
            })
        {
            continue;
        }

        let year = sources.iter().find_map(|a| a.year);
        let cover = sources.iter().find_map(|a| non_empty(&a.cover_path));
        let remote = sources.iter().find_map(|a| non_empty(&a.remote_cover_url));
        let mbid = sources.iter().find_map(|a| non_empty(&a.release_mbid));
        let moved_track_ids = members.iter().map(|t| t.id).collect();
        let source_ids = sources.iter().map(|s| s.id).collect();

        diffs.push(AlbumGroupDiff {
            title: title.to_string(),
            album_artist,
            year,
            cover,
            remote,
            mbid,
            moved_track_ids,
            source_ids,
        });
    }
    diffs
}

impl Database {
    /// Regroups albums by `(title, resolved album artist)`, where the album artist is decided per
    /// album folder (or per explicit `ALBUMARTIST`). Returns the number of albums whose tracks
    /// changed album or album artist.
    ///
    /// Performs reads outside any write transaction, computes diffs in `spawn_blocking`, and skips
    /// opening a write transaction entirely when nothing changed.
    pub async fn reconcile_albums(&self) -> Result<usize, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT t.id, t.path, t.album_id, a.title AS album_title, t.album_artist,
                   t.album_artist_tag, t.is_compilation, t.artist
            FROM tracks t JOIN albums a ON a.id = t.album_id
            ORDER BY t.id;
            "#,
        )
        .fetch_all(&self.pool)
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

        let albums: HashMap<i64, AlbumMeta> = sqlx::query(
            "SELECT id, title, album_artist, year, cover_path, remote_cover_url, release_mbid FROM albums;",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|r| {
            let meta = AlbumMeta {
                id: r.get("id"),
                title: r.get("title"),
                album_artist: r.get("album_artist"),
                year: r.get("year"),
                cover_path: r.get("cover_path"),
                remote_cover_url: r.get("remote_cover_url"),
                release_mbid: r.get("release_mbid"),
            };
            (meta.id, meta)
        })
        .collect();

        let diffs = tokio::task::spawn_blocking(move || compute_album_diffs(tracks, albums))
            .await
            .map_err(|e| StorageError::Migration(format!("Album reconcile task failed: {e}")))?;

        if diffs.is_empty() {
            return Ok(0);
        }

        let mut tx = self.pool.begin().await?;
        let mut changed_albums = 0usize;
        let mut old_album_ids: HashSet<i64> = HashSet::new();
        for diff in diffs {
            let target_id = Self::upsert_reconciled_album_conn(
                &mut tx,
                &diff.title,
                &diff.album_artist,
                diff.year,
                diff.cover.as_deref(),
                diff.remote.as_deref(),
                diff.mbid.as_deref(),
            )
            .await?;

            let moved = sqlx::query(
                "UPDATE tracks SET album_id = ?1, album_artist = ?2
                 WHERE id IN (SELECT value FROM json_each(?3))
                   AND (album_id != ?1 OR COALESCE(album_artist, '') != ?2);",
            )
            .bind(target_id)
            .bind(&diff.album_artist)
            .bind(serde_json::to_string(&diff.moved_track_ids)?)
            .execute(&mut *tx)
            .await?;
            if moved.rows_affected() > 0 {
                changed_albums += 1;
            }
            for source_id in diff.source_ids {
                if source_id == target_id {
                    continue;
                }
                old_album_ids.insert(source_id);
                // Keep a cover lookup record (cooldown) when the target has none yet.
                sqlx::query(
                    "UPDATE OR IGNORE cover_lookup_attempts SET album_id = ?1 WHERE album_id = ?2;",
                )
                .bind(target_id)
                .bind(source_id)
                .execute(&mut *tx)
                .await?;
            }
        }

        for album_id in old_album_ids {
            prune_empty_album_conn(&mut tx, album_id).await?;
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
        year: Option<i64>,
        cover: Option<&str>,
        remote: Option<&str>,
        mbid: Option<&str>,
    ) -> Result<i64, StorageError> {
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
}
