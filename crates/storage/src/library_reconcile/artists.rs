//! Artist credits and the artist index.

use super::*;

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

/// Track id, artist match key, role and position.
type Credit = (i64, String, &'static str, i64);

struct ParsedArtistsPlan {
    credits: Vec<Credit>,
    variants: HashMap<String, HashMap<String, usize>>,
    merged_variants: usize,
}

fn parse_artists_plan(tracks: Vec<(i64, String)>) -> ParsedArtistsPlan {
    let mut credits: Vec<Credit> = Vec::new();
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
    let merged_variants: usize = variants.values().map(|v| v.len().saturating_sub(1)).sum();
    ParsedArtistsPlan {
        credits,
        variants,
        merged_variants,
    }
}

impl Database {
    /// Parses every track's artist tag into credits, gives every spelling-insensitive artist one
    /// `artists` row and rewrites `track_artists` where it differs. Returns how many spelling
    /// variants were merged into another artist.
    ///
    /// Nothing is written when the credits are already right, which is the case after most scans.
    pub async fn reconcile_artists(&self) -> Result<usize, StorageError> {
        let tracks: Vec<(i64, String)> = sqlx::query_as("SELECT id, artist FROM tracks;")
            .fetch_all(&self.pool)
            .await?;

        let plan = tokio::task::spawn_blocking(move || parse_artists_plan(tracks))
            .await
            .map_err(|e| StorageError::Migration(format!("Artist reconcile task failed: {e}")))?;

        {
            let mut conn = self.pool.acquire().await?;
            let (by_key, by_name) = Self::load_existing_artists(&mut conn).await?;
            let names_are_right = by_name.len() == plan.variants.len()
                && plan.variants.iter().all(|(key, names)| {
                    let display = pick_display_name(names.iter().map(|(n, c)| (n.as_str(), *c)));
                    let id = by_key.get(key);
                    id.is_some() && by_name.get(display).map(|(id, _)| id) == id
                });
            if names_are_right
                && Self::tracks_with_other_credits(&mut conn, &plan.credits, &by_key)
                    .await?
                    .is_empty()
            {
                return Ok(plan.merged_variants);
            }
        }

        // Takes the write lock at once: this reads first, and a play saved in between would
        // otherwise make the first write fail.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let (mut by_key, mut by_name) = Self::load_existing_artists(&mut tx).await?;

        let mut artist_ids: HashMap<String, i64> = HashMap::new();
        let mut keys: Vec<&String> = plan.variants.keys().collect();
        keys.sort();
        for key in keys {
            let names = &plan.variants[key];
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

        // Read after the artists were settled: replacing one also drops its credits.
        let changed = Self::tracks_with_other_credits(&mut tx, &plan.credits, &artist_ids).await?;
        let changed_ids: Vec<i64> = changed.iter().copied().collect();
        sqlx::query(
            "DELETE FROM track_artists WHERE track_id IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(&changed_ids)?)
        .execute(&mut *tx)
        .await?;
        let rewritten: Vec<Credit> = plan
            .credits
            .into_iter()
            .filter(|(track_id, ..)| changed.contains(track_id))
            .collect();
        Self::insert_track_artists_chunks(&mut tx, &rewritten, &artist_ids).await?;
        sqlx::query(
            "DELETE FROM artists WHERE NOT EXISTS (SELECT 1 FROM track_artists ta WHERE ta.artist_id = artists.id);",
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(plan.merged_variants)
    }

    /// Incrementally updates `track_artists` only for `track_ids`, leaving untouched tracks and
    /// existing canonical artist display names intact.
    pub async fn reconcile_artists_for_tracks(
        &self,
        track_ids: &[i64],
    ) -> Result<usize, StorageError> {
        if track_ids.is_empty() {
            return Ok(0);
        }
        let unique_ids: Vec<i64> = {
            let mut seen = HashSet::with_capacity(track_ids.len());
            track_ids
                .iter()
                .copied()
                .filter(|id| seen.insert(*id))
                .collect()
        };

        let mut tracks: Vec<(i64, String)> = Vec::with_capacity(unique_ids.len());
        for chunk in unique_ids.chunks(SQLITE_IN_CHUNK) {
            let placeholders = in_placeholders(chunk.len());
            let sql = format!("SELECT id, artist FROM tracks WHERE id IN ({placeholders});");
            let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(*id);
            }
            for row in q.fetch_all(&self.pool).await? {
                tracks.push((row.get("id"), row.get("artist")));
            }
        }
        if tracks.is_empty() {
            return Ok(0);
        }

        let plan = tokio::task::spawn_blocking(move || parse_artists_plan(tracks))
            .await
            .map_err(|e| StorageError::Migration(format!("Artist reconcile task failed: {e}")))?;

        let mut tx = self.pool.begin().await?;
        let (mut by_key, mut by_name) = Self::load_existing_artists(&mut tx).await?;

        let mut artist_ids: HashMap<String, i64> = HashMap::new();
        let mut keys: Vec<&String> = plan.variants.keys().collect();
        keys.sort();
        for key in keys {
            // Preserve the existing canonical artist display name during incremental updates.
            if let Some(&existing_id) = by_key.get(key) {
                artist_ids.insert(key.clone(), existing_id);
                continue;
            }
            let names = &plan.variants[key];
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

        for chunk in unique_ids.chunks(SQLITE_IN_CHUNK) {
            let placeholders = in_placeholders(chunk.len());
            let sql = format!("DELETE FROM track_artists WHERE track_id IN ({placeholders});");
            let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(*id);
            }
            q.execute(&mut *tx).await?;
        }
        Self::insert_track_artists_chunks(&mut tx, &plan.credits, &artist_ids).await?;
        tx.commit().await?;
        Ok(plan.merged_variants)
    }

    async fn load_existing_artists(
        conn: &mut SqliteConnection,
    ) -> Result<(HashMap<String, i64>, HashMap<String, (i64, Option<String>)>), StorageError> {
        let existing = sqlx::query("SELECT id, name, match_key FROM artists;")
            .fetch_all(&mut *conn)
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
        Ok((by_key, by_name))
    }

    /// Tracks whose stored credits differ from `credits`, including those that should have none.
    async fn tracks_with_other_credits(
        conn: &mut SqliteConnection,
        credits: &[Credit],
        artist_ids: &HashMap<String, i64>,
    ) -> Result<HashSet<i64>, StorageError> {
        let stored: Vec<(i64, i64, String, i64)> =
            sqlx::query_as("SELECT track_id, artist_id, role, position FROM track_artists;")
                .fetch_all(conn)
                .await?;
        let mut stored: HashMap<(i64, i64, &str), i64> = stored
            .iter()
            .map(|(track, artist, role, position)| ((*track, *artist, role.as_str()), *position))
            .collect();
        let mut seen = HashSet::with_capacity(credits.len());
        let mut changed = HashSet::new();
        for (track_id, key, role, position) in credits {
            let Some(&artist_id) = artist_ids.get(key) else {
                changed.insert(*track_id);
                continue;
            };
            let credit = (*track_id, artist_id, *role);
            // An artist named twice in one role keeps the first position.
            if seen.insert(credit) && stored.remove(&credit) != Some(*position) {
                changed.insert(*track_id);
            }
        }
        changed.extend(stored.into_keys().map(|(track_id, ..)| track_id));
        Ok(changed)
    }

    async fn insert_track_artists_chunks(
        conn: &mut SqliteConnection,
        credits: &[Credit],
        artist_ids: &HashMap<String, i64>,
    ) -> Result<(), StorageError> {
        for chunk in credits.chunks(CREDIT_INSERT_CHUNK) {
            let values = std::iter::repeat_n("(?, ?, ?, ?)", chunk.len())
                .collect::<Vec<_>>()
                .join(", ");
            let sql = format!(
                "INSERT OR IGNORE INTO track_artists (track_id, artist_id, role, position) VALUES {values};"
            );
            let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
            for (track_id, key, role, position) in chunk {
                q = q
                    .bind(*track_id)
                    .bind(artist_ids[key])
                    .bind(*role)
                    .bind(*position);
            }
            q.execute(&mut *conn).await?;
        }
        Ok(())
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
            if name_holder
                .as_ref()
                .is_some_and(|(holder, _)| *holder == id)
            {
                return Ok(id);
            }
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
