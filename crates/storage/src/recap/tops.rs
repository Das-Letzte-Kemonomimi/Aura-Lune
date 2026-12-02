//! Recap top lists (tracks, artists, albums, genres) with rank movement against the previous period.

use super::dto::{RecapTopsDto, TopItemDto};
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::{Row, SqliteConnection};
use std::collections::HashMap;

const TOP_LIMIT: usize = 10;

#[derive(Clone, Copy)]
enum Kind {
    Track,
    Artist,
    Album,
    Genre,
}

impl Kind {
    /// `(key, name, subtitle, id, album_id, cover_path)` projections and the grouping column.
    fn sql(self) -> &'static str {
        match self {
            Kind::Track => {
                r#"
                SELECT t.id AS key, t.title AS name, t.artist AS subtitle, t.id AS id,
                       t.album_id AS album_id, a.cover_path AS cover_path,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                LEFT JOIN albums a ON a.id = t.album_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                GROUP BY t.id
                "#
            }
            Kind::Artist => {
                r#"
                SELECT COALESCE(ar.name, t.artist) AS key, COALESCE(ar.name, t.artist) AS name,
                       NULL AS subtitle, NULL AS id,
                       MIN(t.album_id) AS album_id, MIN(a.cover_path) AS cover_path,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                LEFT JOIN albums a ON a.id = t.album_id
                LEFT JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'primary'
                LEFT JOIN artists ar ON ar.id = ta.artist_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                  AND TRIM(COALESCE(ar.name, t.artist)) != ''
                GROUP BY COALESCE(ar.name, t.artist)
                "#
            }
            Kind::Album => {
                r#"
                SELECT a.id AS key, a.title AS name, a.album_artist AS subtitle, a.id AS id,
                       a.id AS album_id, a.cover_path AS cover_path,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                JOIN albums a ON a.id = t.album_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                GROUP BY a.id
                "#
            }
            Kind::Genre => {
                r#"
                SELECT t.genre AS name,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                  AND t.genre IS NOT NULL AND TRIM(t.genre) != ''
                GROUP BY t.genre
                "#
            }
        }
    }
}

/// Normalizes a genre tag for case-insensitive, punctuation/space-insensitive grouping.
///
/// Strips all non-alphanumeric characters (including spaces, hyphens, slashes) and
/// lowercases letters so variants like `J-Pop`, `JPop`, and `J-POP` share one bucket.
fn normalize_genre_key(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Scores a raw genre spelling for tie-breaking between equal-weight variants.
fn genre_spelling_rank(name: &str) -> (u8, u8) {
    let has_upper = name.chars().any(char::is_uppercase);
    let has_lower = name.chars().any(char::is_lowercase);
    let mixed_case = u8::from(has_upper && has_lower);
    let has_separator = u8::from(name.chars().any(|c| !c.is_alphanumeric()));
    (mixed_case, has_separator)
}

async fn ranked_genres(
    conn: &mut SqliteConnection,
    from: i64,
    to: i64,
) -> Result<Vec<(String, TopItemDto)>, StorageError> {
    struct GenreBucket {
        plays: i64,
        listened_ms: i64,
        best_name: String,
        best_score: (i64, i64, u8, u8),
    }

    let rows = sqlx::query(Kind::Genre.sql())
        .bind(from)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?;

    let mut buckets: HashMap<String, GenreBucket> = HashMap::new();
    for row in rows {
        let raw_name: String = row.try_get("name")?;
        let trimmed = raw_name.trim();
        let key = normalize_genre_key(trimmed);
        if key.is_empty() {
            continue;
        }
        let plays: i64 = row.try_get("plays")?;
        let listened_ms: i64 = row.try_get("ms")?;
        let (mixed_case, has_sep) = genre_spelling_rank(trimmed);
        let score = (plays, listened_ms, mixed_case, has_sep);

        buckets
            .entry(key)
            .and_modify(|bucket| {
                bucket.plays += plays;
                bucket.listened_ms += listened_ms;
                if score > bucket.best_score
                    || (score == bucket.best_score && trimmed < bucket.best_name.as_str())
                {
                    bucket.best_score = score;
                    bucket.best_name = trimmed.to_string();
                }
            })
            .or_insert_with(|| GenreBucket {
                plays,
                listened_ms,
                best_name: trimmed.to_string(),
                best_score: score,
            });
    }

    let mut ranked: Vec<(String, TopItemDto)> = buckets
        .into_iter()
        .map(|(key, bucket)| {
            (
                key,
                TopItemDto {
                    id: None,
                    name: bucket.best_name,
                    subtitle: None,
                    plays: bucket.plays,
                    listened_ms: bucket.listened_ms,
                    share: 0.0,
                    prev_rank: None,
                    album_id: None,
                    cover_path: None,
                },
            )
        })
        .collect();

    ranked.sort_by(|(ka, a), (kb, b)| {
        b.plays
            .cmp(&a.plays)
            .then_with(|| b.listened_ms.cmp(&a.listened_ms))
            .then_with(|| ka.cmp(kb))
    });
    Ok(ranked)
}

/// Every ranked row of the window: plays first, then listening time, then a stable key.
async fn ranked(
    conn: &mut SqliteConnection,
    kind: Kind,
    from: i64,
    to: i64,
) -> Result<Vec<(String, TopItemDto)>, StorageError> {
    if matches!(kind, Kind::Genre) {
        return ranked_genres(conn, from, to).await;
    }
    let sql = format!("{} ORDER BY plays DESC, ms DESC, key ASC;", kind.sql());
    let rows = sqlx::query(&sql)
        .bind(from)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?;
    rows.iter()
        .map(|row| {
            // The key is an integer id for tracks and albums, text otherwise.
            let key = match row.try_get::<String, _>("key") {
                Ok(text) => text,
                Err(_) => row.try_get::<i64, _>("key")?.to_string(),
            };
            let item = TopItemDto {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                subtitle: row.try_get("subtitle")?,
                plays: row.try_get("plays")?,
                listened_ms: row.try_get("ms")?,
                share: 0.0,
                prev_rank: None,
                album_id: row.try_get("album_id")?,
                cover_path: row.try_get("cover_path")?,
            };
            Ok((key, item))
        })
        .collect::<Result<_, sqlx::Error>>()
        .map_err(StorageError::from)
}

async fn top_list(
    conn: &mut SqliteConnection,
    kind: Kind,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<Vec<TopItemDto>, StorageError> {
    let current = ranked(conn, kind, range.from, range.to).await?;
    let previous: HashMap<String, u32> = if range.has_previous() {
        ranked(conn, kind, range.prev_from, range.prev_to)
            .await?
            .into_iter()
            .enumerate()
            .map(|(index, (key, _))| (key, index as u32 + 1))
            .collect()
    } else {
        HashMap::new()
    };
    let has_previous = !previous.is_empty();

    Ok(current
        .into_iter()
        .take(TOP_LIMIT)
        .map(|(key, mut item)| {
            if total_ms > 0 {
                item.share = item.listened_ms as f64 / total_ms as f64;
            }
            // Without any previous history nothing is "new": there is nothing to compare with.
            item.prev_rank = has_previous.then(|| previous.get(&key).copied()).flatten();
            item
        })
        .collect())
}

pub(super) async fn recap_tops(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<RecapTopsDto, StorageError> {
    Ok(RecapTopsDto {
        tracks: top_list(conn, Kind::Track, range, total_ms).await?,
        artists: top_list(conn, Kind::Artist, range, total_ms).await?,
        albums: top_list(conn, Kind::Album, range, total_ms).await?,
        genres: top_list(conn, Kind::Genre, range, total_ms).await?,
    })
}
