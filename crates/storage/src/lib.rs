//! Persistent storage and the SQLite database (sqlx).
//!
//! Aura-Lune's modular persistence layer:
//! - [`models`]: DTOs, database entities and the [`StorageError`] errors.
//! - [`schema`]: SQLite migrations, table schemas, indexes and default themes.
//! - [`library`]: artists, albums, tracks and duplicate detection.
//! - [`library_merge`]: merging duplicate tracks, path aliases and the pre-refresh backup.
//! - `artist_aliases`: artists the listener merged by hand.
//! - [`library_reconcile`]: one row per artist and album, worked out from the tags.
//! - [`credits`]: cached song credits from MusicBrainz.
//! - [`bookmarks`]: playback bookmarks and multi-point markers (cue points).
//! - [`settings`]: app settings, visual themes and DSP presets.
//! - [`sound_profiles`]: the sound remembered for each output device.
//! - [`playlists`]: the user's playlists and the playback queue state.
//! - [`smart_playlists`]: saved rule-based playlists.
//! - [`stats`]: favourites, ratings, play counters and smart queries (smart playlists).
//! - [`play_events`]: one row per play, written by the playback ticker.
//! - [`recap`]: Recap and Stats queries over `play_events` (ranges, tops, rhythm, habits, sound).
//! - [`backup`]: the parts of a backup file, and matching them to the songs of this library.
//! - `reset`: emptying one part of the data or all of it, and preparing a rebuild of the library.
//! - `repair`: looking for damage in the open database and mending it.
//! - `maintenance`: checking a copy of the database before it replaces the current one.
//! - [`autoplay`]: candidate tracks that continue an ended queue.
//! - [`analysis`]: music analysis results (chords, transcription, waveform peaks, AI models).
//! - `online_matches`: which songs and albums of an online service are in the library.
//! - `track_search`: the search box, on top of the `tracks_fts` index.
//! - [`stems`]: stem separation results and multitrack mix projects (Moises-like).

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod analysis;
mod artist_aliases;
pub mod autoplay;
pub mod backup;
pub mod bookmarks;
pub mod cover_lookup;
pub mod credits;
pub mod embeddings;
pub mod library;
pub mod library_merge;
pub mod library_query;
pub mod library_reconcile;
mod maintenance;
pub mod models;
mod online_matches;
pub mod play_events;
pub mod playlists;
pub mod recap;
mod repair;
mod reset;
pub mod schema;
mod schema_v11;
mod schema_v12;
mod schema_v13;
mod schema_v14;
mod schema_v15;
mod schema_v16;
mod schema_v17;
mod schema_v18;
mod schema_v19;
mod schema_v1_v10;
mod schema_v20;
mod schema_v21;
mod schema_v22;
mod schema_v23;
mod schema_v24;
mod schema_v25;
mod schema_v26;
mod schema_v27;
mod schema_v28;
mod schema_v29;
mod schema_v30;
mod schema_v31;
pub mod settings;
pub mod smart_playlists;
pub mod sound_profiles;
mod sql_helpers;
pub mod stats;
pub mod stems;
pub mod tempo_keys;
mod track_search;

pub use artist_aliases::MergedArtist;
pub use backup::{
    BackupArtistMerge, BackupContents, BackupCuePoint, BackupDevice, BackupPart, BackupPlayEvent,
    BackupPlaylist, BackupPreset, BackupResumePoint, BackupSmartPlaylist, BackupTrack,
    FavouritesPart, OfTrack, PlaylistsPart, PlaysPart, RestoreMode, RestoreSummary, SettingClass,
    SoundPart, ThemesPart, TrackFavourites, TrackPlays, setting_class,
};
pub use embeddings::{EmbeddingCounts, PendingEmbedding};
pub use library::ScanWriteCache;
pub use library_merge::{MergeOutcome, RefreshTrackRow, TrackMerge};
pub use library_query::{
    AlbumWithStatsRecord, ArtistSummary, ArtistTracks, FacetColumn, FacetSelection, LibraryFacets,
    LibrarySummary, LibraryTrackGroup, LibraryTrackPage, LibraryTrackQuery,
};
pub use library_reconcile::{GROUPING_RULES_VERSION, ReconcileSummary, TrackArtist};
pub use models::*;
pub use online_matches::{LibraryMatch, MatchBasis, OnlineItem, OnlineKind};
pub use recap::*;
pub use repair::DatabaseReport;
pub use reset::AnalysisKind;
pub use smart_playlists::SmartTrackRow;
pub use sound_profiles::DeviceSoundProfile;
pub use tempo_keys::{PendingTempoKey, TempoKeyCounts};

use sqlx::Transaction;
use sqlx::sqlite::{Sqlite, SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use std::path::Path;
use std::str::FromStr;
use std::sync::Arc;
use tracing::info;

/// Main SQLite database interface.
#[derive(Clone)]
pub struct Database {
    pub(crate) pool: SqlitePool,
    pub(crate) sounds: Arc<embeddings::SoundCache>,
}

impl Database {
    /// Opens the pool with the performance pragmas, which **every** connection needs for itself: a
    /// page cache of up to 64 MB, temp tables in RAM, 256 MB mmap and a 64 MB WAL journal limit.
    async fn connect(
        options: SqliteConnectOptions,
        max_connections: u32,
    ) -> Result<Self, StorageError> {
        let options = options
            .pragma("temp_store", "MEMORY")
            .pragma("cache_size", "-64000")
            .pragma("mmap_size", "268435456")
            .pragma("journal_size_limit", "67108864");
        let pool = SqlitePoolOptions::new()
            .max_connections(max_connections)
            .idle_timeout(None)
            .max_lifetime(None)
            .connect_with(options)
            .await?;
        Ok(Self {
            pool,
            sounds: Arc::default(),
        })
    }

    /// Creates an in-memory database (useful for tests and ephemeral sessions).
    ///
    /// Every `sqlite::memory:` connection is a separate, empty database, so the pool has exactly
    /// one connection; otherwise queries could reach a database without the schema.
    pub async fn new_in_memory() -> Result<Self, StorageError> {
        let db = Self::connect(SqliteConnectOptions::from_str("sqlite::memory:")?, 1).await?;
        db.run_migrations().await?;
        Ok(db)
    }

    /// Opens or creates the database at the given path on disk.
    ///
    /// The path is passed as a file name (not a URL), so `?`, `#`, `%` and names
    /// outside UTF-8 work correctly.
    pub async fn open(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let path = path.as_ref();
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
            .synchronous(sqlx::sqlite::SqliteSynchronous::Normal)
            .busy_timeout(std::time::Duration::from_secs(15));
        let db = Self::connect(options, 4).await?;
        if let Err(e) = db.migrate_or_mend().await {
            // The caller may put another file in its place, which Windows refuses for an open one.
            db.close().await;
            return Err(e);
        }
        info!("SQLite database initialised: {}", path.display());
        Ok(db)
    }

    /// Begins a transaction that writes, with the write lock taken up front.
    ///
    /// A deferred transaction that reads first and then has to upgrade to a write after another
    /// connection committed fails at once with SQLITE_BUSY_SNAPSHOT (the busy timeout does not
    /// apply), which would lose the change. This one waits instead.
    pub(crate) async fn begin_write(&self) -> Result<Transaction<'static, Sqlite>, StorageError> {
        Ok(self.pool.begin_with("BEGIN IMMEDIATE").await?)
    }

    /// Runs `PRAGMA optimize;` so SQLite refreshes query-planner statistics before shutdown.
    pub async fn optimize(&self) -> Result<(), StorageError> {
        sqlx::query("PRAGMA optimize;").execute(&self.pool).await?;
        Ok(())
    }

    /// Merges the pieces the search index was written in, which makes searches faster after many
    /// tracks were added.
    pub async fn optimize_search_index(&self) -> Result<(), StorageError> {
        sqlx::query("INSERT INTO tracks_fts (tracks_fts) VALUES ('optimize');")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Returns a reference to the internal SQLite connection pool.
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}
