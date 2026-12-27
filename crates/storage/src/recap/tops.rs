//! Recap top lists (tracks, artists, albums, genres) with rank movement against the previous period.

use super::dto::{RecapTopsDto, TopItemDto};
use super::genres::{GENRE_SQL, ranked_genres};
use crate::StorageError;
use crate::sql_helpers::{ARTIST_NAME, PRIMARY_ARTIST_JOIN, own_cover_sql};
use domain::album_grouping::UNKNOWN_ALBUM;
use domain::playlist::TrackCoverRef;
use domain::recap_range::ResolvedRange;
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqliteConnection};
use std::collections::HashMap;

const TOP_LIMIT: usize = 10;
/// More milliseconds than anyone listens: puts every album cover before every song of its own.
const COVER_FIRST: i64 = 1 << 50;

#[derive(Clone, Copy)]
enum Kind {
    Track,
    Artist,
    Album,
    Genre,
}

impl Kind {
    /// `(key, name, subtitle, id, album_id, cover_path)` projections and the grouping column.
    ///
    /// The cover of the album that holds the songs without one belongs to whichever song was
    /// scanned first. It is left out, and `own_cover_of` names a song that shows its own artwork.
    /// A top song also does when the pictures in its album differ; an artist shows the album cover.
    fn sql(self) -> String {
        let no_album = format!("LOWER(TRIM(COALESCE(a.title, ''))) = LOWER('{UNKNOWN_ALBUM}')");
        let cover_path =
            format!("CASE WHEN {no_album} THEN NULL ELSE NULLIF(a.cover_path, '') END");
        let own_cover_of = format!("CASE WHEN {no_album} THEN t.id END");
        match self {
            Kind::Track => {
                let own_cover = own_cover_sql();
                format!(
                    r#"
                SELECT t.id AS key, t.title AS name, t.artist AS subtitle, t.id AS id,
                       t.album_id AS album_id,
                       CASE WHEN {own_cover} THEN NULL ELSE NULLIF(a.cover_path, '') END AS cover_path,
                       CASE WHEN {own_cover} THEN t.id END AS own_cover_of, t.modified_time, t.file_size,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                LEFT JOIN albums a ON a.id = t.album_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                GROUP BY t.id
                "#
                )
            }
            Kind::Artist => {
                format!(
                    r#"
                SELECT name AS key, name, NULL AS subtitle, NULL AS id, album_id, cover_path,
                       own_cover_of, modified_time, file_size,
                       SUM(plays) AS plays, SUM(ms) AS ms,
                       -- With one MAX() SQLite takes the bare columns from that same row: the
                       -- artist's most played album that has a cover, or else their most played
                       -- song without an album.
                       MAX(CASE WHEN cover_path IS NOT NULL THEN ms + {COVER_FIRST}
                                WHEN own_cover_of IS NOT NULL THEN ms
                                ELSE -1 END) AS cover_ms
                FROM (
                    SELECT {ARTIST_NAME} AS name, a.id AS album_id, {cover_path} AS cover_path,
                           {own_cover_of} AS own_cover_of, t.modified_time, t.file_size,
                           COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                    FROM play_events e
                    JOIN tracks t ON t.id = e.track_id
                    LEFT JOIN albums a ON a.id = t.album_id
                    {PRIMARY_ARTIST_JOIN}
                    WHERE e.started_at >= ?1 AND e.started_at < ?2
                      AND {ARTIST_NAME} != ''
                    GROUP BY 1, a.id, own_cover_of
                )
                GROUP BY name
                "#
                )
            }
            Kind::Album => format!(
                r#"
                SELECT a.id AS key, a.title AS name, a.album_artist AS subtitle, a.id AS id,
                       a.id AS album_id, {cover_path} AS cover_path,
                       NULL AS own_cover_of, NULL AS modified_time, NULL AS file_size,
                       COALESCE(SUM(e.counted), 0) AS plays, SUM(e.listened_ms) AS ms
                FROM play_events e
                JOIN tracks t ON t.id = e.track_id
                JOIN albums a ON a.id = t.album_id
                WHERE e.started_at >= ?1 AND e.started_at < ?2
                GROUP BY a.id
                "#
            ),
            Kind::Genre => GENRE_SQL.to_string(),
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
            let own_cover = match row.try_get("own_cover_of")? {
                Some(track_id) => Some(TrackCoverRef {
                    track_id,
                    modified_time: row.try_get("modified_time")?,
                    file_size: row.try_get("file_size")?,
                }),
                None => None,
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
                own_cover,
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
