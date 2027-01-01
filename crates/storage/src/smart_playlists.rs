//! Saved smart playlists and the tracks their rules pick.

use crate::{Database, StorageError};
use domain::smart_playlist::{
    DateTest, MatchMode, NumberTest, SmartPlaylist, SmartRule, SmartRules, SmartSortField,
    SmartTrack,
};
use sqlx::sqlite::SqliteArguments;
use sqlx::{Arguments, FromRow};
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

/// What SQL needs to know to leave out the tracks a rule does not pick.
enum RuleSql {
    Condition(String),
    /// The rule is on the text tag in this column, see [`Database::tag_condition`].
    Tag(&'static str),
}

/// It may let through a track too many, as [`SmartRules::select`] has the last word.
fn rule_sql(rule: &SmartRule, now: i64) -> RuleSql {
    RuleSql::Condition(match rule {
        SmartRule::PlayCount(test) => number_condition("COALESCE(play_count, 0)", *test),
        SmartRule::Rating(test) => number_condition("COALESCE(rating, 0)", *test),
        SmartRule::Bpm(test) => number_condition("bpm", *test),
        SmartRule::BitDepth(test) => number_condition("bit_depth", *test),
        SmartRule::LastPlayed(test) => date_condition("last_played_at", *test, now),
        SmartRule::DateAdded(test) => date_condition("added_at", *test, now),
        SmartRule::Favorite { value: true } => "is_favorite = 1".to_string(),
        SmartRule::Favorite { value: false } => "COALESCE(is_favorite, 0) = 0".to_string(),
        SmartRule::Key(_) => return RuleSql::Tag("initial_key"),
        SmartRule::Genre(_) => return RuleSql::Tag("genre"),
        SmartRule::Format(_) => return RuleSql::Tag("format"),
    })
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
        let rows: Vec<(i64, String, String)> = sqlx::query_as(
            "SELECT id, name, rules_json FROM smart_playlists ORDER BY name COLLATE NOCASE;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|(id, name, json)| match serde_json::from_str(&json) {
                Ok(rules) => Some(SmartPlaylist { id, name, rules }),
                Err(e) => {
                    warn!("Skipping smart playlist '{name}' with unreadable rules: {e}");
                    None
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
            return Err(StorageError::invalid("A smart playlist needs a name"));
        }
        rules.validate()?;
        let json = serde_json::to_string(rules)?;
        let query = match id {
            None => sqlx::query_scalar(
                "INSERT INTO smart_playlists (name, rules_json) VALUES (?1, ?2) RETURNING id;",
            ),
            Some(id) => sqlx::query_scalar(
                "UPDATE smart_playlists
                 SET name = ?2, rules_json = ?3, updated_at = strftime('%s', 'now')
                 WHERE id = ?1 RETURNING id;",
            )
            .bind(id),
        };
        let saved: Option<i64> = query
            .bind(name)
            .bind(json)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| {
                if e.as_database_error()
                    .is_some_and(sqlx::error::DatabaseError::is_unique_violation)
                {
                    StorageError::invalid(format!(
                        "A smart playlist called '{name}' already exists"
                    ))
                } else {
                    e.into()
                }
            })?;
        saved.ok_or_else(|| StorageError::invalid("This smart playlist no longer exists"))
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
            conditions.push(match rule_sql(rule, now) {
                RuleSql::Condition(condition) => condition,
                RuleSql::Tag(column) => self.tag_condition(column, rule, now, &mut args).await?,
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
        column: &str,
        rule: &SmartRule,
        now: i64,
        args: &mut SqliteArguments,
    ) -> Result<String, StorageError> {
        let stored: Vec<Option<String>> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT DISTINCT {column} FROM tracks;"
        )))
        .fetch_all(&self.pool)
        .await?;
        let test = rule.prepare();
        let accepts = |value: Option<&str>| {
            let track = SmartTrack {
                key: value,
                genre: value,
                format: value.unwrap_or_default(),
                ..SmartTrack::default()
            };
            test(&track, now)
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
