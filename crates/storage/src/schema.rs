//! SQLite database schema, optimisation pragmas, indexes and version migrations.

use crate::{Database, StorageError};
use tracing::warn;

/// The newest `PRAGMA user_version`, the one [`Database::run_migrations`] ends with.
pub const SCHEMA_VERSION: i32 = 31;

/// The oldest release that still works with a library of [`SCHEMA_VERSION`]. The app offers to go
/// back to the previous release only from this one on. Raise it to the release being prepared when a
/// migration changes something that older releases read or write; a new table or index does not.
pub const OLDEST_COMPATIBLE_RELEASE: &str = "3.2.0";
/// The `PRAGMA user_version` that release ends with. The migrations after it run again when somebody
/// goes back a version and then updates, so they must be safe to repeat.
pub const OLDEST_COMPATIBLE_SCHEMA: i32 = 29;

/// Copies `listening_history` into `play_events` (v10, and once more in v22 before the drop).
/// `INSERT OR IGNORE` on the unique `play_key` skips rows that were already copied.
pub(crate) const COPY_LISTENING_HISTORY_SQL: &str = r#"
    INSERT OR IGNORE INTO play_events (
        play_key, track_id, started_at, ended_at, listened_ms,
        track_duration_ms, end_reason, counted
    )
    SELECT 'legacy-' || h.id,
           h.track_id,
           MAX(h.played_at - h.duration_ms / 1000, 0),
           h.played_at,
           h.duration_ms,
           COALESCE(t.duration_ms, 0),
           'legacy',
           h.duration_ms >= 15000
    FROM listening_history h
    JOIN tracks t ON t.id = h.track_id;
"#;

impl Database {
    /// Initialises the database tables and indexes and applies the schema migrations.
    pub async fn run_migrations(&self) -> Result<(), StorageError> {
        // Performance pragmas (cache, temp_store, mmap) are set per connection
        // in `Database::connect_options`, not here (here they would reach only one pool connection).
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS artists (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE
            );

            CREATE TABLE IF NOT EXISTS albums (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                album_artist TEXT NOT NULL,
                year INTEGER,
                cover_path TEXT,
                release_mbid TEXT,
                remote_cover_url TEXT,
                UNIQUE(title, album_artist)
            );

            CREATE TABLE IF NOT EXISTS tracks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album_artist TEXT,
                album_id INTEGER REFERENCES albums(id),
                disc_no INTEGER,
                track_no INTEGER,
                duration_ms INTEGER NOT NULL,
                format TEXT NOT NULL,
                sample_rate INTEGER NOT NULL,
                channels INTEGER NOT NULL,
                bit_depth INTEGER,
                file_size INTEGER NOT NULL,
                modified_time INTEGER NOT NULL,
                is_favorite BOOLEAN DEFAULT 0,
                play_count INTEGER DEFAULT 0,
                last_played_at INTEGER,
                total_play_time_ms INTEGER DEFAULT 0,
                bpm REAL,
                initial_key TEXT,
                replaygain_track_gain REAL,
                replaygain_track_peak REAL,
                rating INTEGER DEFAULT 0,
                added_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS playback_bookmarks (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                position_ms INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS dsp_presets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                engine TEXT NOT NULL,
                pitch_semitones REAL NOT NULL,
                tempo_ratio REAL NOT NULL,
                rate_ratio REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS themes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                schema_version INTEGER NOT NULL,
                tokens_json TEXT NOT NULL,
                background_ref TEXT,
                overlay_opacity REAL NOT NULL,
                blur_radius REAL NOT NULL,
                attribution TEXT
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlists (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL DEFAULT 0,
                cover_path TEXT,
                pinned INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,
                PRIMARY KEY (playlist_id, track_id, position)
            );

            CREATE TABLE IF NOT EXISTS queue_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                queue_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                cursor_json TEXT
            );

            CREATE TABLE IF NOT EXISTS track_bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                position_ms INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS track_chords (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                file_hash TEXT NOT NULL,
                analyzer_version TEXT NOT NULL,
                beat_grid_json TEXT NOT NULL,
                chords_json TEXT NOT NULL,
                user_overrides_json TEXT,
                created_at INTEGER NOT NULL,
                bpm REAL,
                musical_key TEXT,
                camelot TEXT
            );

            CREATE TABLE IF NOT EXISTS track_transcriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                file_hash TEXT NOT NULL,
                analyzer_version TEXT NOT NULL,
                notes_json TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                bpm REAL
            );

            CREATE TABLE IF NOT EXISTS stem_tracks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                file_hash TEXT NOT NULL,
                model_name TEXT NOT NULL,
                stems_dir TEXT NOT NULL,
                vocals_path TEXT NOT NULL,
                drums_path TEXT NOT NULL,
                bass_path TEXT NOT NULL,
                other_path TEXT NOT NULL,
                piano_path TEXT,
                guitar_path TEXT,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_models (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                task_type TEXT NOT NULL,
                file_path TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                license TEXT NOT NULL,
                download_url TEXT,
                description TEXT NOT NULL DEFAULT '',
                installed_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS stem_projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER NOT NULL,
                track_hash TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                cover_uri TEXT,
                status TEXT NOT NULL,
                progress REAL NOT NULL DEFAULT 0.0,
                model_name TEXT NOT NULL,
                disk_size_bytes INTEGER NOT NULL DEFAULT 0,
                active_mix_name TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS stem_project_channels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL REFERENCES stem_projects(id) ON DELETE CASCADE,
                stem_id TEXT NOT NULL,
                name TEXT NOT NULL,
                parent_stem TEXT,
                file_path TEXT NOT NULL,
                color_hex TEXT NOT NULL,
                quality_tier TEXT NOT NULL,
                volume REAL NOT NULL DEFAULT 0.75,
                pan REAL NOT NULL DEFAULT 0.0,
                mute INTEGER NOT NULL DEFAULT 0,
                solo INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS stem_project_mixes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL REFERENCES stem_projects(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                channels_json TEXT NOT NULL,
                master_volume REAL NOT NULL DEFAULT 1.0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS track_waveforms (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                sample_count INTEGER NOT NULL,
                peaks_json TEXT NOT NULL,
                bands_json TEXT NOT NULL DEFAULT '[]',
                analyzer_version TEXT NOT NULL DEFAULT '',
                file_modified_time INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS cover_lookup_attempts (
                album_id INTEGER PRIMARY KEY REFERENCES albums(id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                attempted_at INTEGER NOT NULL,
                error_detail TEXT
            );

            CREATE TABLE IF NOT EXISTS discord_cover_lookups (
                cache_key TEXT PRIMARY KEY,
                album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE,
                url TEXT,
                expires_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
            CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(album_artist);
            CREATE INDEX IF NOT EXISTS idx_playlist_tracks_pos ON playlist_tracks(playlist_id, position);
            CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id);
            CREATE INDEX IF NOT EXISTS idx_tracks_dup_key ON tracks(LOWER(TRIM(title)), LOWER(TRIM(artist)));
            -- `tracks.path` already has an index from its UNIQUE constraint.
            DROP INDEX IF EXISTS idx_tracks_path;
            CREATE INDEX IF NOT EXISTS idx_track_bookmarks_track ON track_bookmarks(track_id);
            CREATE INDEX IF NOT EXISTS idx_track_chords_track ON track_chords(track_id);
            CREATE INDEX IF NOT EXISTS idx_track_chords_hash ON track_chords(file_hash);
            CREATE INDEX IF NOT EXISTS idx_track_transcriptions_track ON track_transcriptions(track_id);
            CREATE INDEX IF NOT EXISTS idx_track_transcriptions_hash ON track_transcriptions(file_hash);
            CREATE INDEX IF NOT EXISTS idx_stem_tracks_track ON stem_tracks(track_id);
            CREATE INDEX IF NOT EXISTS idx_stem_tracks_hash ON stem_tracks(file_hash);
            CREATE INDEX IF NOT EXISTS idx_stem_projects_track ON stem_projects(track_id);
            CREATE INDEX IF NOT EXISTS idx_stem_projects_hash ON stem_projects(track_hash);
            CREATE INDEX IF NOT EXISTS idx_stem_channels_proj ON stem_project_channels(project_id);
            CREATE INDEX IF NOT EXISTS idx_stem_mixes_proj ON stem_project_mixes(project_id);
            "#,
        )
        .execute(&self.pool)
        .await?;

        // Backward compatibility: versioned migrations via PRAGMA user_version
        let user_version: i32 = sqlx::query_scalar("PRAGMA user_version;")
            .fetch_one(&self.pool)
            .await?;

        if user_version < 1 {
            self.migrate_v1().await?;
        }

        if user_version < 2 {
            self.migrate_v2().await?;
        }
        if user_version < 3 {
            self.migrate_v3().await?;
        }
        if user_version < 4 {
            self.migrate_v4().await?;
        }
        if user_version < 5 {
            self.migrate_v5().await?;
        }
        if user_version < 6 {
            self.migrate_v6().await?;
        }
        if user_version < 7 {
            self.migrate_v7().await?;
        }
        if user_version < 8 {
            self.migrate_v8().await?;
        }
        if user_version < 9 {
            self.migrate_v9().await?;
        }
        if user_version < 10 {
            self.migrate_v10().await?;
        }
        if user_version < 11 {
            self.migrate_v11().await?;
        }
        if user_version < 12 {
            self.migrate_v12().await?;
        }
        if user_version < 13 {
            self.migrate_v13().await?;
        }
        if user_version < 14 {
            self.migrate_v14().await?;
        }
        if user_version < 15 {
            self.migrate_v15().await?;
        }

        if user_version < 16 {
            self.migrate_v16().await?;
        }
        if user_version < 17 {
            self.migrate_v17().await?;
        }
        if user_version < 18 {
            self.migrate_v18().await?;
        }
        if user_version < 19 {
            self.migrate_v19().await?;
        }
        if user_version < 20 {
            self.migrate_v20().await?;
        }
        if user_version < 21 {
            self.migrate_v21().await?;
        }
        if user_version < 22 {
            self.migrate_v22().await?;
        }
        if user_version < 23 {
            self.migrate_v23().await?;
        }
        if user_version < 24 {
            self.migrate_v24().await?;
        }
        if user_version < 25 {
            self.migrate_v25().await?;
        }
        if user_version < 26 {
            self.migrate_v26().await?;
        }
        if user_version < 27 {
            self.migrate_v27().await?;
        }
        if user_version < 28 {
            self.migrate_v28().await?;
        }
        if user_version < 29 {
            self.migrate_v29().await?;
        }
        if user_version < 30 {
            self.migrate_v30().await?;
        }
        if user_version < 31 {
            self.migrate_v31().await?;
        }

        // The tables are in place, so the library can be used. What follows is not worth stopping
        // the app for: with damage in one table, the listener needs the repair and the safety
        // copies in the settings.
        if let Err(e) = self.seed_themes().await {
            warn!("Could not bring the built-in themes up to date: {e}");
        }
        // Only makes queries faster, but reads every table.
        if let Err(e) = sqlx::query("PRAGMA optimize=0x10002;")
            .execute(&self.pool)
            .await
        {
            warn!("Could not refresh the query statistics: {e}");
        }

        Ok(())
    }

    /// Makes sure every default theme exists and brings stored built-in themes up to the current
    /// default colours.
    async fn seed_themes(&self) -> Result<(), StorageError> {
        for theme in domain::default_themes() {
            let Some(mut stored) = self.get_theme(&theme.id).await? else {
                self.save_theme(&theme).await?;
                continue;
            };
            if domain::upgrade_builtin_theme(&mut stored) {
                self.save_theme(&stored).await?;
            }
        }
        if self.get_app_setting("active_theme_id").await?.is_none() {
            self.set_app_setting("active_theme_id", "cyber-kitsune")
                .await?;
        }
        Ok(())
    }
}
