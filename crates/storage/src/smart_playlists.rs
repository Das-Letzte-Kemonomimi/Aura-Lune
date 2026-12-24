//! Saved smart playlists and the tracks their rules pick.

use crate::{Database, StorageError};
use domain::DomainError;
use domain::smart_playlist::{
    DateTest, MatchMode, NumberTest, SmartPlaylist, SmartRule, SmartRules, SmartSortField,
    SmartTrack,
};
use sqlx::sqlite::SqliteArguments;
use sqlx::{Arguments, FromRow, Row};
use tracing::warn;

const SECONDS_PER_DAY: i64 = 86_400;

/// The columns of a track that rules look at, without the rest of the row.
#[derive(Debug, Clone, FromRow)]
pub struct SmartTrackRow {
    id: i64,
    title: String,
    artist: String,
    genre: Option<String>,
    format: String,
    bit_depth: Option<i64>,
    play_count: Option<i64>,
    last_played_at: Option<i64>,
    rating: Option<i64>,
    is_favorite: Option<bool>,
    bpm: Option<f64>,
    initial_key: Option<String>,
    added_at: Option<i64>,
}

impl SmartTrackRow {
    /// The genre tag as stored.
    pub fn genre(&self) -> Option<&str> {
        self.genre.as_deref()
    }
}

impl<'a> From<&'a SmartTrackRow> for SmartTrack<'a> {
    fn from(track: &'a SmartTrackRow) -> Self {
        Self {
            id: track.id,
            title: &track.title,
            artist: &track.artist,
            genre: track.genre.as_deref(),
            format: &track.format,
            bit_depth: track.bit_depth,
            play_count: track.play_count.unwrap_or(0),
            last_played_at: track.last_played_at,
            rating: track.rating.unwrap_or(0),
            favorite: track.is_favorite.unwrap_or(false),
            bpm: track.bpm,
            key: track.initial_key.as_deref(),
            added_at: track.added_at,
        }
    }
}

/// The order the library lists tracks in, which is the order of an index.
const LIBRARY_ORDER: &str =
    "ORDER BY artist COLLATE NOCASE, album_id, track_no, title COLLATE NOCASE, id";

/// The SQL condition of a rule on numbers, dates or favourites. It may let through a track too
/// many, as [`SmartRules::select`] has the last word. `None` for a rule on a text tag, which
/// [`Database::tag_condition`] handles.
fn rule_condition(rule: &SmartRule, now: i64) -> Option<String> {
    match rule {
        SmartRule::PlayCount(test) => Some(number_condition("COALESCE(play_count, 0)", *test)),
        SmartRule::Rating(test) => Some(number_condition("COALESCE(rating, 0)", *test)),
        SmartRule::Bpm(test) => Some(number_condition("bpm", *test)),
        SmartRule::BitDepth(test) => Some(number_condition("bit_depth", *test)),
        SmartRule::LastPlayed(test) => Some(date_condition("last_played_at", *test, now)),
        SmartRule::DateAdded(test) => Some(date_condition("added_at", *test, now)),
        SmartRule::Favorite { value: true } => Some("is_favorite = 1".to_string()),
        SmartRule::Favorite { value: false } => Some("COALESCE(is_favorite, 0) = 0".to_string()),
        SmartRule::Key(_) | SmartRule::Genre(_) | SmartRule::Format(_) => None,
    }
}

/// Rules compare rounded values, so a value half a step outside still counts.
fn number_condition(column: &str, test: NumberTest) -> String {
    let (from, to) = match test {
        NumberTest::Is(value) => (Some(value.round()), Some(value.round())),
        NumberTest::AtLeast(value) => (Some(value), None),
        NumberTest::AtMost(value) => (None, Some(value)),
        NumberTest::Between(a, b) => (Some(a.min(b)), Some(a.max(b))),
    };
    // The debug form keeps the exponent of huge numbers, which SQL reads as well.
    let from = from.map(|value| format!("{column} >= {:?}", value - 0.5));
    let to = to.map(|value| format!("{column} <= {:?}", value + 0.5));
    let bounds: Vec<String> = from.into_iter().chain(to).collect();
    format!("({})", bounds.join(" AND "))
}

fn date_condition(column: &str, test: DateTest, now: i64) -> String {
    let since = |days: u32| now - i64::from(days) * SECONDS_PER_DAY;
    match test {
        DateTest::WithinDays(days) => format!("({column} > 0 AND {column} >= {})", since(days)),
        DateTest::NotWithinDays(days) => format!(
            "({column} IS NULL OR {column} <= 0 OR {column} < {})",
            since(days)
        ),
    }
}

impl Database {
    /// Every saved smart playlist, ordered by name. A row whose rules this version cannot read
    /// (written by a newer one) is left out.
    pub async fn list_smart_playlists(&self) -> Result<Vec<SmartPlaylist>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, name, rules_json FROM smart_playlists ORDER BY name COLLATE NOCASE;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let name: String = row.get("name");
                match serde_json::from_str(row.get("rules_json")) {
                    Ok(rules) => Some(SmartPlaylist {
                        id: row.get("id"),
                        name,
                        rules,
                    }),
                    Err(e) => {
                        warn!("Skipping smart playlist '{name}' with unreadable rules: {e}");
                        None
                    }
                }
            })
            .collect())
    }

    /// Creates a smart playlist (`id` is `None`) or replaces an existing one. Returns its id.
    ///
    /// Fails with a validation error for an empty or taken name, invalid rules or an unknown id.
    pub async fn save_smart_playlist(
        &self,
        id: Option<i64>,
        name: &str,
        rules: &SmartRules,
    ) -> Result<i64, StorageError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(
                DomainError::Validation("A smart playlist needs a name".to_string()).into(),
            );
        }
        rules.validate()?;
        let json = serde_json::to_string(rules)?;
        let query = match id {
            None => sqlx::query_scalar(
                "INSERT INTO smart_playlists (name, rules_json) VALUES (?1, ?2) RETURNING id;",
            )
            .bind(name)
            .bind(json),
            Some(id) => sqlx::query_scalar(
                "UPDATE smart_playlists SET name = ?1, rules_json = ?2, updated_at = strftime('%s', 'now') WHERE id = ?3 RETURNING id;",
            )
            .bind(name)
            .bind(json)
            .bind(id),
        };
        let saved: Option<i64> = query.fetch_optional(&self.pool).await.map_err(|e| {
            if e.as_database_error()
                .is_some_and(|db| db.is_unique_violation())
            {
                StorageError::from(DomainError::Validation(format!(
                    "A smart playlist called '{name}' already exists"
                )))
            } else {
                StorageError::from(e)
            }
        })?;
        saved.ok_or_else(|| {
            DomainError::Validation("This smart playlist no longer exists".to_string()).into()
        })
    }

    /// Deletes a saved smart playlist. The tracks stay in the library.
    pub async fn delete_smart_playlist(&self, id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM smart_playlists WHERE id = ?1;")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// The library tracks the rules pick at `now` (Unix seconds), as ids in playlist order.
    pub async fn smart_playlist_track_ids(
        &self,
        rules: &SmartRules,
        now: i64,
    ) -> Result<Vec<i64>, StorageError> {
        rules.validate()?;
        let (filter, args) = self.prefilter(rules, now).await?;
        // A shuffle orders every track by its id alone, so the order they are read in is lost.
        let shuffled = rules
            .sort
            .is_some_and(|sort| sort.field == SmartSortField::Random);
        let order = if shuffled { "" } else { LIBRARY_ORDER };
        let records = self.smart_tracks(&filter, order, args).await?;
        let rules = rules.clone();
        tokio::task::spawn_blocking(move || {
            let tracks: Vec<SmartTrack<'_>> = records.iter().map(SmartTrack::from).collect();
            rules.select(&tracks, now)
        })
        .await
        .map_err(|e| StorageError::Task(e.to_string()))
    }

    /// What rules look at, for every track in library order.
    pub async fn list_smart_tracks(&self) -> Result<Vec<SmartTrackRow>, StorageError> {
        self.smart_tracks("", LIBRARY_ORDER, SqliteArguments::default())
            .await
    }

    /// The `WHERE` clause that every track the rules pick satisfies, so the others are never
    /// loaded, and its arguments.
    async fn prefilter(
        &self,
        rules: &SmartRules,
        now: i64,
    ) -> Result<(String, SqliteArguments), StorageError> {
        let mut conditions = Vec::with_capacity(rules.rules.len());
        let mut args = SqliteArguments::default();
        for rule in &rules.rules {
            conditions.push(match rule_condition(rule, now) {
                Some(condition) => condition,
                None => self.tag_condition(rule, now, &mut args).await?,
            });
        }
        if conditions.is_empty() {
            return Ok((String::new(), args));
        }
        let joiner = match rules.match_mode {
            MatchMode::All => " AND ",
            MatchMode::Any => " OR ",
        };
        Ok((format!("WHERE {}", conditions.join(joiner)), args))
    }

    /// The condition of a rule on a text tag. A library repeats few different values, so the rule
    /// is asked about each of them and SQL compares with those it accepts.
    async fn tag_condition(
        &self,
        rule: &SmartRule,
        now: i64,
        args: &mut SqliteArguments,
    ) -> Result<String, StorageError> {
        let column = match rule {
            SmartRule::Key(_) => "initial_key",
            SmartRule::Genre(_) => "genre",
            SmartRule::Format(_) => "format",
            _ => return Ok("1 = 1".to_string()),
        };
        let stored: Vec<Option<String>> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT DISTINCT {column} FROM tracks;"
        )))
        .fetch_all(&self.pool)
        .await?;
        let accepts = |value: Option<&str>| {
            let track = SmartTrack {
                key: value,
                genre: value,
                format: value.unwrap_or_default(),
                ..SmartTrack::default()
            };
            rule.matches(&track, now)
        };
        let accepted: Vec<&str> = stored
            .iter()
            .flatten()
            .map(String::as_str)
            .filter(|value| accepts(Some(value)))
            .collect();
        let _ = args.add(serde_json::to_string(&accepted)?);
        let listed = format!("{column} IN (SELECT value FROM json_each(?))");
        if accepts(None) {
            return Ok(format!("({listed} OR {column} IS NULL)"));
        }
        Ok(listed)
    }

    async fn smart_tracks(
        &self,
        filter: &str,
        order: &str,
        args: SqliteArguments,
    ) -> Result<Vec<SmartTrackRow>, StorageError> {
        let sql = format!(
            "SELECT id, title, artist, genre, format, bit_depth, play_count, last_played_at,
                    rating, is_favorite, bpm, initial_key, added_at
             FROM tracks {filter} {order};"
        );
        Ok(sqlx::query_as_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?)
    }
}
