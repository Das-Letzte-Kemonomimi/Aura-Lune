//! Recap top lists (tracks, artists, albums, genres) with rank movement against the previous period.

use super::dto::{RecapTopsDto, TopItemDto};
use super::genres::{GENRE_SQL, ranked_genres};
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::sqlite::SqliteRow;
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
                SELECT name AS key, name, NULL AS subtitle, NULL AS id, album_id, cover_path,
                       SUM(plays) AS plays, SUM(ms) AS ms,
                       -- With one MAX() SQLite takes album_id and cover_path from that same row:
                       -- the artist's most played album that has a cover.
                       MAX(CASE WHEN cover_path IS NULL THEN -1 ELSE ms END) AS cover_ms
                FROM (
                    SELECT COALESCE(ar.name, t.artist) AS name, a.id AS album_id, a.cover_path,
                           COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                    FROM play_events e
                    JOIN tracks t ON t.id = e.track_id
                    LEFT JOIN albums a ON a.id = t.album_id
                    LEFT JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'primary'
                    LEFT JOIN artists ar ON ar.id = ta.artist_id
                    WHERE e.started_at >= ?1 AND e.started_at < ?2
                      AND TRIM(COALESCE(ar.name, t.artist)) != ''
                    GROUP BY 1, a.id
                )
                GROUP BY name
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
            Kind::Genre => GENRE_SQL,
        }
    }
}

/// Plays first, then listening time, then a stable key.
const RANK_ORDER: &str = "plays DESC, ms DESC, key ASC";

/// The ranked rows of the window: the first `TOP_LIMIT`, or every genre, ordered by listening time.
async fn ranked(
    conn: &mut SqliteConnection,
    kind: Kind,
    from: i64,
    to: i64,
) -> Result<Vec<(String, TopItemDto)>, StorageError> {
    if matches!(kind, Kind::Genre) {
        return ranked_genres(conn, from, to).await;
    }
    let sql = format!("{} ORDER BY {RANK_ORDER} LIMIT {TOP_LIMIT};", kind.sql());
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?;
    rows.iter()
        .map(|row| {
            let key = row_key(row)?;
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

/// The key is an integer id for tracks and albums, text otherwise.
fn row_key(row: &SqliteRow) -> Result<String, sqlx::Error> {
    match row.try_get::<String, _>("key") {
        Ok(text) => Ok(text),
        Err(_) => Ok(row.try_get::<i64, _>("key")?.to_string()),
    }
}

/// Where the items with these keys ranked in the window; those not in it are left out.
async fn ranks_of(
    conn: &mut SqliteConnection,
    kind: Kind,
    keys: &[&str],
    from: i64,
    to: i64,
) -> Result<HashMap<String, u32>, StorageError> {
    if matches!(kind, Kind::Genre) {
        return Ok(ranked_genres(conn, from, to)
            .await?
            .into_iter()
            .zip(1..)
            .map(|((key, _), rank)| (key, rank))
            .collect());
    }
    let sql = format!(
        "SELECT key, rank FROM (
             SELECT key, ROW_NUMBER() OVER (ORDER BY {RANK_ORDER}) AS rank FROM ({})
         ) WHERE CAST(key AS TEXT) IN (SELECT value FROM json_each(?3));",
        kind.sql()
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .bind(serde_json::to_string(keys)?)
        .fetch_all(&mut *conn)
        .await?;
    rows.iter()
        .map(|row| Ok((row_key(row)?, row.try_get("rank")?)))
        .collect::<Result<_, sqlx::Error>>()
        .map_err(StorageError::from)
}

async fn top_list(
    conn: &mut SqliteConnection,
    kind: Kind,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<(Vec<TopItemDto>, i64), StorageError> {
    let current = ranked(conn, kind, range.from, range.to).await?;
    let keys: Vec<&str> = current.iter().map(|(key, _)| key.as_str()).collect();
    let previous = if range.has_previous() && !keys.is_empty() {
        ranks_of(conn, kind, &keys, range.prev_from, range.prev_to).await?
    } else {
        HashMap::new()
    };

    let rest_ms = current
        .iter()
        .skip(TOP_LIMIT)
        .map(|(_, item)| item.listened_ms)
        .sum();
    let top = current
        .into_iter()
        .take(TOP_LIMIT)
        .map(|(key, mut item)| {
            if total_ms > 0 {
                item.share = item.listened_ms as f64 / total_ms as f64;
            }
            item.prev_rank = previous.get(&key).copied();
            item
        })
        .collect();
    Ok((top, rest_ms))
}

pub(super) async fn recap_tops(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<RecapTopsDto, StorageError> {
    let (genres, genres_other_ms) = top_list(conn, Kind::Genre, range, total_ms).await?;
    Ok(RecapTopsDto {
        tracks: top_list(conn, Kind::Track, range, total_ms).await?.0,
        artists: top_list(conn, Kind::Artist, range, total_ms).await?.0,
        albums: top_list(conn, Kind::Album, range, total_ms).await?.0,
        genres,
        genres_other_ms,
    })
}
