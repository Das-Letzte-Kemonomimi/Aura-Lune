//! Genre ranking: multi-genre splitting, merging of spellings and time-based order.

use super::dto::TopItemDto;
use crate::StorageError;
use domain::genre::statistic_genres;
use sqlx::SqliteConnection;
use std::cmp::Reverse;
use std::collections::HashMap;

const GENRE_SQL: &str = r#"
    SELECT t.genre, COALESCE(SUM(e.counted), 0), SUM(e.listened_ms)
    FROM play_events e
    JOIN tracks t ON t.id = e.track_id
    WHERE e.started_at >= ?1 AND e.started_at < ?2
      AND t.genre IS NOT NULL AND TRIM(t.genre) != ''
    GROUP BY t.genre
"#;

#[derive(Default)]
struct Bucket {
    plays: i64,
    listened_ms: i64,
    /// `(plays, ms)` of every spelling that merged into this genre.
    spellings: HashMap<String, (i64, i64)>,
}

impl Bucket {
    /// The most played spelling. Ties prefer mixed case, then separators, then the
    /// lexicographically smaller name.
    fn display_name(&self) -> String {
        self.spellings
            .iter()
            .max_by_key(|&(name, &(plays, ms))| {
                let has_upper = name.chars().any(char::is_uppercase);
                let has_lower = name.chars().any(char::is_lowercase);
                let has_separator = name.chars().any(|c| !c.is_alphanumeric());
                (
                    plays,
                    ms,
                    has_upper && has_lower,
                    has_separator,
                    Reverse(name.as_str()),
                )
            })
            .map_or_default(|(name, _)| name.clone())
    }
}

/// Every genre of the window: listening time first, then plays, then a stable key.
///
/// A track with several genres splits its listening time evenly between them, so the genre times
/// add up to the real listening time. Each of its genres gets the full play count.
pub(super) async fn ranked_genres(
    conn: &mut SqliteConnection,
    from: i64,
    to: i64,
) -> Result<Vec<(String, TopItemDto)>, StorageError> {
    let rows: Vec<(String, i64, i64)> = sqlx::query_as(GENRE_SQL)
        .bind(from)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?;

    let mut buckets: HashMap<String, Bucket> = HashMap::new();
    for (tag, plays, listened_ms) in rows {
        let genres = statistic_genres(&tag);
        let count = genres.len() as i64;
        for (index, genre) in genres.into_iter().enumerate() {
            // The first genre takes the division remainder, so no millisecond is lost.
            let remainder = if index == 0 { listened_ms % count } else { 0 };
            let ms = listened_ms / count + remainder;
            let bucket = buckets.entry(genre.key).or_default();
            bucket.plays += plays;
            bucket.listened_ms += ms;
            let spelling = bucket.spellings.entry(genre.name).or_default();
            spelling.0 += plays;
            spelling.1 += ms;
        }
    }

    let mut ranked: Vec<(String, TopItemDto)> = buckets
        .into_iter()
        .map(|(key, bucket)| {
            let item = TopItemDto {
                name: bucket.display_name(),
                plays: bucket.plays,
                listened_ms: bucket.listened_ms,
                ..TopItemDto::default()
            };
            (key, item)
        })
        .collect();

    ranked.sort_by_cached_key(|(key, item)| {
        (Reverse(item.listened_ms), Reverse(item.plays), key.clone())
    });
    Ok(ranked)
}
