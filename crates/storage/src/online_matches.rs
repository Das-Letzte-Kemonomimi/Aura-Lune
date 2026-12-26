//! Which songs and albums of an online service are in the library: by the id a download was
//! recorded under (`track_origins`), else by their tags ([`domain::online_match`]).

use crate::{Database, StorageError, TrackRecord};
use domain::online_match::{
    LibrarySong, WantedAlbum, WantedSong, pick_library_song, song_title_key,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// What kind of online item is asked about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnlineKind {
    Track,
    Album,
    /// A playlist or an artist, which has no counterpart in the library.
    Other,
}

/// One item of an online service, with what is known about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnlineItem {
    pub provider_id: String,
    /// Tells apart the servers of one provider; empty for YouTube.
    pub scope: String,
    pub external_id: String,
    pub kind: OnlineKind,
    pub title: String,
    /// The artists, as the service writes them.
    pub subtitle: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
}

/// How an online item was found in the library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchBasis {
    /// The track was downloaded as this very item.
    Exact,
    /// Its tags and length say that it is the same song.
    SameSong,
    /// An album of this title and artist has songs in the library.
    Album,
}

/// What the library has of an online item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryMatch {
    pub basis: MatchBasis,
    pub track_id: Option<i64>,
    pub album_id: Option<i64>,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub format: Option<String>,
    /// For an album: how many of its songs the library has.
    pub track_count: Option<i64>,
}

/// The tracks recorded under some ids of one provider and scope. `?1` = provider, `?2` = scope,
/// `?3` = the ids as JSON.
const EXACT_SQL: &str = "
    SELECT o.external_id, t.id, t.title, t.artist, t.album_id, a.title, t.format
    FROM track_origins o
    JOIN tracks t ON t.id = o.track_id
    LEFT JOIN albums a ON a.id = t.album_id
    WHERE o.provider_id = ?1 AND o.scope = ?2
      AND o.external_id IN (SELECT value FROM json_each(?3))
    ORDER BY t.id;";

/// The ids alone of the tracks [`EXACT_SQL`] finds, with the same parameters.
const ORIGIN_SQL: &str = "
    SELECT external_id, track_id FROM track_origins
    WHERE provider_id = ?1 AND scope = ?2
      AND external_id IN (SELECT value FROM json_each(?3))
    ORDER BY track_id;";

/// The tracks of some artists (`?1`, match keys as JSON) or with some titles (`?2`, as JSON). The
/// titles find fresh downloads, whose artists are not sorted out yet.
const CANDIDATES_SQL: &str = "
    SELECT t.id, t.title, t.artist, t.album_id, a.title, t.duration_ms, t.format,
           (SELECT ar.name FROM track_artists ta JOIN artists ar ON ar.id = ta.artist_id
             WHERE ta.track_id = t.id AND ta.role = 'primary'
             ORDER BY ta.position LIMIT 1)
    FROM tracks t
    LEFT JOIN albums a ON a.id = t.album_id
    WHERE t.id IN (
        SELECT ta.track_id FROM artists ar
          JOIN track_artists ta ON ta.artist_id = ar.id AND ta.role = 'primary'
         WHERE ar.match_key IN (SELECT value FROM json_each(?1))
        UNION
        SELECT id FROM tracks WHERE title COLLATE NOCASE IN (SELECT value FROM json_each(?2)));";

/// The albums with some titles (`?1`, lower case, as JSON) or of some artists (`?2`, match keys as
/// JSON), and how many songs they hold. The artists find titles spelled another way.
const ALBUMS_SQL: &str = "
    SELECT a.id, a.title, a.album_artist, COUNT(t.id)
    FROM albums a
    JOIN tracks t ON t.album_id = a.id
    WHERE a.id IN (
        SELECT id FROM albums WHERE LOWER(TRIM(title)) IN (SELECT value FROM json_each(?1))
        UNION
        SELECT theirs.album_id FROM artists ar
          JOIN track_artists ta ON ta.artist_id = ar.id AND ta.role = 'primary'
          JOIN tracks theirs ON theirs.id = ta.track_id
         WHERE ar.match_key IN (SELECT value FROM json_each(?2)))
    GROUP BY a.id;";

type ExactRow = (
    String,
    i64,
    String,
    String,
    Option<i64>,
    Option<String>,
    String,
);

#[derive(sqlx::FromRow)]
struct CandidateRow(
    i64,
    String,
    String,
    Option<i64>,
    Option<String>,
    i64,
    String,
    Option<String>,
);

fn track_match(
    basis: MatchBasis,
    track_id: i64,
    title: &str,
    artist: &str,
    album_id: Option<i64>,
    album: Option<&str>,
    format: &str,
) -> LibraryMatch {
    LibraryMatch {
        basis,
        track_id: Some(track_id),
        album_id,
        title: title.to_string(),
        artist: artist.to_string(),
        album: album.map(str::to_string),
        format: Some(format.to_string()),
        track_count: None,
    }
}

fn json<'a>(values: impl IntoIterator<Item = &'a str>) -> Result<String, StorageError> {
    let unique: BTreeSet<&str> = values.into_iter().collect();
    Ok(serde_json::to_string(&unique)?)
}

impl Database {
    /// Records that `track_id` is what the provider knows as each of `external_ids`.
    pub async fn add_track_origins(
        &self,
        track_id: i64,
        provider_id: &str,
        scope: &str,
        external_ids: &[&str],
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for external_id in external_ids.iter().filter(|id| !id.is_empty()) {
            sqlx::query(
                "INSERT OR IGNORE INTO track_origins (provider_id, scope, external_id, track_id)
                 VALUES (?1, ?2, ?3, ?4);",
            )
            .bind(provider_id)
            .bind(scope)
            .bind(external_id)
            .bind(track_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Forgets which online items `track_id` is, for a row whose file is a new one.
    pub async fn clear_track_origins(&self, track_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM track_origins WHERE track_id = ?1;")
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// The tracks recorded under each of `external_ids`, with their album titles, oldest first.
    pub async fn get_tracks_by_origin(
        &self,
        provider_id: &str,
        scope: &str,
        external_ids: &[&str],
    ) -> Result<HashMap<String, Vec<(TrackRecord, Option<String>)>>, StorageError> {
        let origins: Vec<(String, i64)> = sqlx::query_as(ORIGIN_SQL)
            .bind(provider_id)
            .bind(scope)
            .bind(json(external_ids.iter().copied())?)
            .fetch_all(&self.pool)
            .await?;
        let ids: Vec<i64> = origins.iter().map(|(_, id)| *id).collect();
        let tracks = self.get_tracks_with_album_by_ids(&ids).await?;
        let mut found: HashMap<String, Vec<_>> = HashMap::new();
        for (external_id, track_id) in origins {
            if let Some(track) = tracks.get(&track_id) {
                found.entry(external_id).or_default().push(track.clone());
            }
        }
        Ok(found)
    }

    /// The ids under which one provider and scope know `track_id`.
    pub async fn get_track_origins(
        &self,
        track_id: i64,
        provider_id: &str,
        scope: &str,
    ) -> Result<Vec<String>, StorageError> {
        let ids = sqlx::query_scalar(
            "SELECT external_id FROM track_origins
             WHERE track_id = ?1 AND provider_id = ?2 AND scope = ?3
             ORDER BY external_id;",
        )
        .bind(track_id)
        .bind(provider_id)
        .bind(scope)
        .fetch_all(&self.pool)
        .await?;
        Ok(ids)
    }

    /// What the library has of each item, in the order of `items`.
    pub async fn match_online_items(
        &self,
        items: Vec<OnlineItem>,
    ) -> Result<Vec<Option<LibraryMatch>>, StorageError> {
        let mut found: Vec<Option<LibraryMatch>> = vec![None; items.len()];
        self.match_by_origin(&items, &mut found).await?;
        self.match_songs_by_tags(&items, &mut found).await?;
        self.match_albums(&items, &mut found).await?;
        Ok(found)
    }

    async fn match_by_origin(
        &self,
        items: &[OnlineItem],
        found: &mut [Option<LibraryMatch>],
    ) -> Result<(), StorageError> {
        let mut sources: BTreeMap<(&str, &str), Vec<usize>> = BTreeMap::new();
        for (i, item) in items.iter().enumerate() {
            if item.kind == OnlineKind::Track && !item.external_id.is_empty() {
                let source = (item.provider_id.as_str(), item.scope.as_str());
                sources.entry(source).or_default().push(i);
            }
        }
        for ((provider_id, scope), indices) in sources {
            let ids = json(indices.iter().map(|&i| items[i].external_id.as_str()))?;
            let rows: Vec<ExactRow> = sqlx::query_as(EXACT_SQL)
                .bind(provider_id)
                .bind(scope)
                .bind(ids)
                .fetch_all(&self.pool)
                .await?;
            // Of several copies, the first one.
            let mut by_id: HashMap<&str, &ExactRow> = HashMap::new();
            for row in &rows {
                by_id.entry(row.0.as_str()).or_insert(row);
            }
            for i in indices {
                found[i] = by_id.get(items[i].external_id.as_str()).map(|row| {
                    let (_, id, title, artist, album_id, album, format) = *row;
                    track_match(
                        MatchBasis::Exact,
                        *id,
                        title,
                        artist,
                        *album_id,
                        album.as_deref(),
                        format,
                    )
                });
            }
        }
        Ok(())
    }

    async fn match_songs_by_tags(
        &self,
        items: &[OnlineItem],
        found: &mut [Option<LibraryMatch>],
    ) -> Result<(), StorageError> {
        let wanted: Vec<(usize, WantedSong)> = items
            .iter()
            .enumerate()
            .filter(|(i, item)| found[*i].is_none() && item.kind == OnlineKind::Track)
            .map(|(i, item)| {
                let song = WantedSong::new(
                    &item.title,
                    item.subtitle.as_deref(),
                    item.album.as_deref(),
                    item.duration_ms,
                );
                (i, song)
            })
            .filter(|(_, song)| song.can_match())
            .collect();
        if wanted.is_empty() {
            return Ok(());
        }

        let artists = json(wanted.iter().flat_map(|(_, song)| song.artist_keys()))?;
        let titles = wanted.iter().flat_map(|(_, song)| song.titles());
        let titles = json(titles.map(String::as_str))?;
        let rows: Vec<CandidateRow> = sqlx::query_as(CANDIDATES_SQL)
            .bind(artists)
            .bind(titles)
            .fetch_all(&self.pool)
            .await?;

        // An artist can have thousands of songs, each with a title to fold.
        let matched = tokio::task::spawn_blocking(move || {
            let songs: Vec<LibrarySong> = rows
                .iter()
                .map(|row| {
                    LibrarySong::new(
                        row.0,
                        &row.1,
                        &row.2,
                        row.7.as_deref(),
                        row.4.as_deref(),
                        row.5,
                    )
                })
                .collect();
            let mut by_title: HashMap<&str, Vec<&LibrarySong>> = HashMap::new();
            for song in &songs {
                by_title.entry(song.title_key()).or_default().push(song);
            }
            let by_id: HashMap<i64, &CandidateRow> = rows.iter().map(|row| (row.0, row)).collect();
            wanted
                .iter()
                .filter_map(|(index, song)| {
                    let titles: BTreeSet<&str> = song.title_keys().collect();
                    let candidates = titles.iter().filter_map(|title| by_title.get(title));
                    let id = pick_library_song(song, candidates.flatten().copied())?;
                    let row = by_id.get(&id)?;
                    let matched = track_match(
                        MatchBasis::SameSong,
                        row.0,
                        &row.1,
                        &row.2,
                        row.3,
                        row.4.as_deref(),
                        &row.6,
                    );
                    Some((*index, matched))
                })
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|e| StorageError::Task(e.to_string()))?;
        for (index, matched) in matched {
            found[index] = Some(matched);
        }
        Ok(())
    }

    async fn match_albums(
        &self,
        items: &[OnlineItem],
        found: &mut [Option<LibraryMatch>],
    ) -> Result<(), StorageError> {
        let wanted: Vec<(usize, WantedAlbum)> = items
            .iter()
            .enumerate()
            .filter(|(_, item)| item.kind == OnlineKind::Album)
            .map(|(i, item)| (i, WantedAlbum::new(&item.title, item.subtitle.as_deref())))
            .collect();
        if wanted.is_empty() {
            return Ok(());
        }

        let titles = wanted.iter().flat_map(|(_, album)| album.titles());
        let titles = json(titles.map(String::as_str))?;
        let artists = json(wanted.iter().flat_map(|(_, album)| album.artist_keys()))?;
        let mut rows: Vec<(i64, String, String, i64)> = sqlx::query_as(ALBUMS_SQL)
            .bind(titles)
            .bind(artists)
            .fetch_all(&self.pool)
            .await?;
        // The fullest album first, so that it is the one found.
        rows.sort_by_key(|row| (std::cmp::Reverse(row.3), row.0));
        let keys: Vec<String> = rows.iter().map(|row| song_title_key(&row.1)).collect();

        for (index, album) in wanted {
            let same = rows
                .iter()
                .zip(&keys)
                .find(|((_, _, artist, _), key)| album.is_titled(key) && album.is_by(artist));
            found[index] = same.map(|((id, title, artist, count), _)| LibraryMatch {
                basis: MatchBasis::Album,
                track_id: None,
                album_id: Some(*id),
                title: title.clone(),
                artist: artist.clone(),
                album: Some(title.clone()),
                format: None,
                track_count: Some(*count),
            });
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "online_matches_test.rs"]
mod tests;
