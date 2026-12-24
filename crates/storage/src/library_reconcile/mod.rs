//! Regroups the library: one row per artist, one row per album.
//!
//! The raw tags on `tracks` are the source, together with the artists merged by hand.
//! [`ArtistDirectory`] turns them into artists, and both the track credits and the album artists
//! come from it, so the two can never disagree. A plan of what differs from the stored rows is
//! worked out without touching the database, and a write transaction is opened only when the plan
//! has something in it.

mod albums;
mod artists;

use crate::artist_aliases::load_aliases;
use crate::{Database, StorageError};
use domain::artist_directory::{ArtistAlias, ArtistDirectory};
use sqlx::SqliteConnection;
use std::collections::HashMap;
use std::sync::Arc;

pub use artists::{ArtistIndexEntry, TrackArtist};

/// Version of the grouping rules. Raise it when a change should regroup existing libraries, which
/// happens once at the next start.
pub const GROUPING_RULES_VERSION: i64 = 1;

/// What [`Database::reconcile_library`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ReconcileSummary {
    /// Albums that were renamed, merged, split or given other tracks.
    pub albums_regrouped: usize,
    /// Spellings that stand for an artist shown under another spelling.
    pub artists_merged: usize,
    /// Whether anything was written.
    pub changed: bool,
}

/// Everything the grouping depends on.
#[derive(PartialEq)]
struct Library {
    tracks: Vec<TrackRow>,
    albums: Vec<AlbumRow>,
    artists: Vec<ArtistRow>,
    credits: Vec<CreditRow>,
    /// The artists merged by hand.
    aliases: Vec<ArtistAlias>,
}

#[derive(PartialEq, sqlx::FromRow)]
struct TrackRow {
    id: i64,
    path: String,
    artist: String,
    album_id: Option<i64>,
    album_artist: Option<String>,
    album_artist_tag: Option<String>,
    is_compilation: bool,
    disc_no: Option<i64>,
}

#[derive(PartialEq, sqlx::FromRow)]
struct AlbumRow {
    id: i64,
    title: String,
    album_artist: String,
    year: Option<i64>,
    cover_path: Option<String>,
    remote_cover_url: Option<String>,
    release_mbid: Option<String>,
}

#[derive(PartialEq, sqlx::FromRow)]
struct ArtistRow {
    id: i64,
    name: String,
    match_key: Option<String>,
}

#[derive(PartialEq, sqlx::FromRow)]
struct CreditRow {
    track_id: i64,
    artist_id: i64,
    role: String,
    position: i64,
}

impl Library {
    async fn load(conn: &mut SqliteConnection) -> Result<Self, StorageError> {
        Ok(Self {
            tracks: sqlx::query_as(
                "SELECT id, path, artist, album_id, album_artist, album_artist_tag,
                        is_compilation, disc_no
                 FROM tracks ORDER BY id;",
            )
            .fetch_all(&mut *conn)
            .await?,
            albums: sqlx::query_as(
                "SELECT id, title, album_artist, year, cover_path, remote_cover_url, release_mbid
                 FROM albums ORDER BY id;",
            )
            .fetch_all(&mut *conn)
            .await?,
            artists: sqlx::query_as("SELECT id, name, match_key FROM artists ORDER BY id;")
                .fetch_all(&mut *conn)
                .await?,
            credits: sqlx::query_as(
                "SELECT track_id, artist_id, role, position FROM track_artists
                 ORDER BY track_id, position, artist_id, role;",
            )
            .fetch_all(&mut *conn)
            .await?,
            aliases: load_aliases(conn).await?,
        })
    }

    fn directory(&self) -> ArtistDirectory {
        let mut artist_tags: HashMap<&str, usize> = HashMap::new();
        let mut album_artist_tags: HashMap<&str, usize> = HashMap::new();
        for track in &self.tracks {
            *artist_tags.entry(&track.artist).or_default() += 1;
            if let Some(tag) = &track.album_artist_tag {
                *album_artist_tags.entry(tag).or_default() += 1;
            }
        }
        ArtistDirectory::build(artist_tags, album_artist_tags, &self.aliases)
    }
}

/// The differences between the stored rows and what the tags say.
struct Plan {
    artists: artists::ArtistPlan,
    albums: albums::AlbumPlan,
}

impl Plan {
    async fn of(library: Arc<Library>) -> Result<Self, StorageError> {
        tokio::task::spawn_blocking(move || {
            let directory = library.directory();
            Self {
                artists: artists::ArtistPlan::of(&library, &directory),
                albums: albums::AlbumPlan::of(&library, &directory),
            }
        })
        .await
        .map_err(|e| StorageError::Migration(format!("Library regrouping failed: {e}")))
    }

    fn is_empty(&self) -> bool {
        self.artists.is_empty() && self.albums.is_empty()
    }

    fn summary(&self) -> ReconcileSummary {
        ReconcileSummary {
            albums_regrouped: self.albums.len(),
            artists_merged: self.artists.merged_spellings,
            changed: !self.is_empty(),
        }
    }
}

impl Database {
    /// Brings artists, track credits and albums in line with the tags of all tracks.
    ///
    /// Always looks at the whole library: whether `A, B` is two people, and which spelling names an
    /// artist, depends on every other track.
    pub async fn reconcile_library(&self) -> Result<ReconcileSummary, StorageError> {
        let library = {
            // One snapshot for all queries.
            let mut tx = self.pool.begin().await?;
            Arc::new(Library::load(&mut tx).await?)
        };
        let mut plan = Plan::of(Arc::clone(&library)).await?;
        if plan.is_empty() {
            return Ok(plan.summary());
        }

        // Takes the write lock at once: this reads first, and a play saved in between would
        // otherwise make the first write fail.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let current = Library::load(&mut tx).await?;
        if current != *library {
            plan = Plan::of(Arc::new(current)).await?;
        }
        let summary = plan.summary();
        plan.artists.apply(&mut tx).await?;
        plan.albums.apply(&mut tx).await?;
        tx.commit().await?;
        Ok(summary)
    }
}
