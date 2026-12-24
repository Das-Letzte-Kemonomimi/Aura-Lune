//! The filter pane: how many tracks each genre, artist, album, composer, format and decade has.

use super::builder::YEAR_SQL;
use crate::{Database, StorageError};
use domain::genre::split_genres;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::collections::HashMap;
use std::hash::Hash;

/// The picked value of each column.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FacetSelection {
    pub genre: Option<String>,
    pub artist: Option<String>,
    pub album: Option<i64>,
    pub composer: Option<String>,
    pub format: Option<String>,
    /// First year of the decade.
    pub decade: Option<i64>,
}

/// One column, counted over the tracks that the picks in the other columns leave.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FacetColumn<T> {
    /// Whether any track of the library has a value here, whatever is picked.
    pub in_library: bool,
    /// Tracks left by the other columns, with or without a value here.
    pub total: u64,
    /// Values with their tracks, in no particular order. A track counts under each of its values.
    pub values: Vec<(T, u64)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryFacets {
    pub genre: FacetColumn<String>,
    pub artist: FacetColumn<String>,
    pub album: FacetColumn<i64>,
    pub composer: FacetColumn<String>,
    pub format: FacetColumn<String>,
    pub decade: FacetColumn<i64>,
}

/// The tags of a track that the columns list.
#[derive(FromRow)]
struct FacetRow {
    id: i64,
    artist: String,
    genre: Option<String>,
    composer: Option<String>,
    format: String,
    album_id: Option<i64>,
    year: Option<i64>,
}

/// Primary artists: the names by id, and the ids of each track.
struct Credits {
    names: HashMap<i64, String>,
    by_track: HashMap<i64, Vec<i64>>,
}

impl Credits {
    /// The artists a track is listed under. A track without credits has its raw tag.
    fn of<'a>(&'a self, row: &'a FacetRow) -> Vec<&'a str> {
        if let Some(ids) = self.by_track.get(&row.id) {
            return ids
                .iter()
                .filter_map(|id| self.names.get(id))
                .map(String::as_str)
                .collect();
        }
        let tag = row.artist.trim();
        if tag.is_empty() {
            Vec::new()
        } else {
            vec![tag]
        }
    }
}

struct Counter<T> {
    in_library: bool,
    total: u64,
    counts: HashMap<T, u64>,
}

impl<T: Eq + Hash> Counter<T> {
    fn new() -> Self {
        Self {
            in_library: false,
            total: 0,
            counts: HashMap::new(),
        }
    }

    /// Notes a track with these `values`. `is_left`: the other columns leave the track.
    fn add<Q>(&mut self, values: &[&Q], is_left: bool)
    where
        T: std::borrow::Borrow<Q>,
        Q: Eq + Hash + ToOwned<Owned = T> + ?Sized,
    {
        self.in_library |= !values.is_empty();
        if !is_left {
            return;
        }
        self.total += 1;
        for value in values {
            match self.counts.get_mut(*value) {
                Some(count) => *count += 1,
                None => {
                    self.counts.insert((*value).to_owned(), 1);
                }
            }
        }
    }

    fn into_column(self) -> FacetColumn<T> {
        FacetColumn {
            in_library: self.in_library,
            total: self.total,
            values: self.counts.into_iter().collect(),
        }
    }
}

/// Whether the picked value, if any, is one of a track's `values`.
fn matches<Q: PartialEq + ?Sized>(picked: Option<&Q>, values: &[&Q]) -> bool {
    picked.is_none_or(|picked| values.contains(&picked))
}

fn count(rows: &[FacetRow], credits: &Credits, picked: &FacetSelection) -> LibraryFacets {
    let mut genre = Counter::new();
    let mut artist = Counter::new();
    let mut album = Counter::new();
    let mut composer = Counter::new();
    let mut format = Counter::new();
    let mut decade = Counter::new();

    for row in rows {
        let genres = split_genres(row.genre.as_deref().unwrap_or_default());
        let artists = credits.of(row);
        let albums: Vec<&i64> = row.album_id.iter().collect();
        let composers = split_genres(row.composer.as_deref().unwrap_or_default());
        let format_name = row.format.to_uppercase();
        let formats: Vec<&str> = (!format_name.is_empty())
            .then_some(format_name.as_str())
            .into_iter()
            .collect();
        let decade_start = row.year.filter(|year| *year > 0).map(|y| y / 10 * 10);
        let decades: Vec<&i64> = decade_start.iter().collect();

        let fits = [
            matches(picked.genre.as_deref(), &genres),
            matches(picked.artist.as_deref(), &artists),
            matches(picked.album.as_ref(), &albums),
            matches(picked.composer.as_deref(), &composers),
            matches(picked.format.as_deref(), &formats),
            matches(picked.decade.as_ref(), &decades),
        ];
        let misses = fits.iter().filter(|fit| !**fit).count();
        // Left by the other columns: nothing misses, or only this column does.
        let is_left = |column: usize| misses == 0 || (misses == 1 && !fits[column]);

        genre.add(&genres, is_left(0));
        artist.add(&artists, is_left(1));
        album.add(&albums, is_left(2));
        composer.add(&composers, is_left(3));
        format.add(&formats, is_left(4));
        decade.add(&decades, is_left(5));
    }

    LibraryFacets {
        genre: genre.into_column(),
        artist: artist.into_column(),
        album: album.into_column(),
        composer: composer.into_column(),
        format: format.into_column(),
        decade: decade.into_column(),
    }
}

impl Database {
    /// Counts every column of the filter pane over the whole library.
    pub async fn query_library_facets(
        &self,
        picked: FacetSelection,
    ) -> Result<LibraryFacets, StorageError> {
        let sql = format!(
            "SELECT t.id, t.artist, t.genre, t.composer, t.format, t.album_id, {YEAR_SQL} AS year \
             FROM tracks t LEFT JOIN albums a ON a.id = t.album_id;"
        );
        let rows: Vec<FacetRow> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
            .fetch_all(&self.pool)
            .await?;
        let names: Vec<(i64, String)> = sqlx::query_as("SELECT id, name FROM artists;")
            .fetch_all(&self.pool)
            .await?;
        let primary: Vec<(i64, i64)> =
            sqlx::query_as("SELECT track_id, artist_id FROM track_artists WHERE role = 'primary';")
                .fetch_all(&self.pool)
                .await?;

        tokio::task::spawn_blocking(move || {
            let mut by_track: HashMap<i64, Vec<i64>> = HashMap::new();
            for (track_id, artist_id) in primary {
                by_track.entry(track_id).or_default().push(artist_id);
            }
            let credits = Credits {
                names: names.into_iter().collect(),
                by_track,
            };
            count(&rows, &credits, &picked)
        })
        .await
        .map_err(|e| StorageError::Task(e.to_string()))
    }
}
