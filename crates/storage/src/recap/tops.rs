//! Recap top lists (tracks, artists, albums, genres) with rank movement against the previous period.

use super::dto::{RecapTopsDto, TopItemDto};
use super::genres::ranked_genres;
use super::share;
use crate::StorageError;
use crate::sql_helpers::{ARTIST_NAME, PRIMARY_ARTIST_JOIN, own_cover_sql};
use domain::album_grouping::UNKNOWN_ALBUM;
use domain::playlist::TrackCoverRef;
use domain::recap_range::ResolvedRange;
use sqlx::{FromRow, Row, SqliteConnection};
use std::collections::HashMap;

const TOP_LIMIT: usize = 10;
/// More milliseconds than anyone listens: puts every album cover before every song of its own.
const COVER_FIRST: i64 = 1 << 50;

#[derive(Clone, Copy)]
enum Kind {
    Track,
    Artist,
    Album,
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
        }
    }
}

/// Plays first, then listening time, then a stable key.
const RANK_ORDER: &str = "plays DESC, ms DESC, key ASC";

/// The first `TOP_LIMIT` rows of the window.
async fn ranked(
    conn: &mut SqliteConnection,
    kind: Kind,
    from: i64,
    to: i64,
) -> Result<Vec<(String, TopItemDto)>, StorageError> {
    // The key is an id for tracks and albums, and text for artists.
    let sql = format!(
        "SELECT *, CAST(key AS TEXT) AS key_text FROM ({})
         ORDER BY {RANK_ORDER} LIMIT {TOP_LIMIT};",
        kind.sql()
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .fetch_all(conn)
        .await?;
    rows.iter()
        .map(|row| {
            let mut item = TopItemDto::from_row(row)?;
            if let Some(track_id) = row.try_get("own_cover_of")? {
                item.own_cover = Some(TrackCoverRef {
                    track_id,
                    modified_time: row.try_get("modified_time")?,
                    file_size: row.try_get("file_size")?,
                });
            }
            Ok((row.try_get("key_text")?, item))
        })
        .collect()
}

/// Where the items with these keys ranked in the window; those not in it are left out.
async fn ranks_of(
    conn: &mut SqliteConnection,
    kind: Kind,
    keys: &[&str],
    from: i64,
    to: i64,
) -> Result<HashMap<String, u32>, StorageError> {
    let sql = format!(
        "SELECT CAST(key AS TEXT), rank FROM (
             SELECT key, ROW_NUMBER() OVER (ORDER BY {RANK_ORDER}) AS rank FROM ({})
         ) WHERE CAST(key AS TEXT) IN (SELECT value FROM json_each(?3));",
        kind.sql()
    );
    let ranks: Vec<(String, u32)> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .bind(serde_json::to_string(keys)?)
        .fetch_all(conn)
        .await?;
    Ok(ranks.into_iter().collect())
}

/// The list with the share of the listening time and the earlier rank of each item.
fn finished(
    items: impl IntoIterator<Item = (String, TopItemDto)>,
    previous: &HashMap<String, u32>,
    total_ms: i64,
) -> Vec<TopItemDto> {
    items
        .into_iter()
        .map(|(key, item)| TopItemDto {
            share: share(item.listened_ms, total_ms),
            prev_rank: previous.get(&key).copied(),
            ..item
        })
        .collect()
}

async fn top_list(
    conn: &mut SqliteConnection,
    kind: Kind,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<Vec<TopItemDto>, StorageError> {
    let current = ranked(conn, kind, range.from, range.to).await?;
    let keys: Vec<&str> = current.iter().map(|(key, _)| key.as_str()).collect();
    let previous = if range.has_previous() && !keys.is_empty() {
        ranks_of(conn, kind, &keys, range.prev_from, range.prev_to).await?
    } else {
        HashMap::new()
    };
    Ok(finished(current, &previous, total_ms))
}

pub(super) async fn recap_tops(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    total_ms: i64,
) -> Result<RecapTopsDto, StorageError> {
    let mut genres = ranked_genres(conn, range.from, range.to).await?;
    let others = genres.split_off(genres.len().min(TOP_LIMIT));
    let previous_genres = if range.has_previous() && !genres.is_empty() {
        ranked_genres(conn, range.prev_from, range.prev_to).await?
    } else {
        Vec::new()
    };
    let genre_ranks = previous_genres
        .into_iter()
        .zip(1..)
        .map(|((key, _), rank)| (key, rank))
        .collect();
    Ok(RecapTopsDto {
        tracks: top_list(conn, Kind::Track, range, total_ms).await?,
        artists: top_list(conn, Kind::Artist, range, total_ms).await?,
        albums: top_list(conn, Kind::Album, range, total_ms).await?,
        genres: finished(genres, &genre_ranks, total_ms),
        genres_other_ms: others.iter().map(|(_, item)| item.listened_ms).sum(),
    })
}
