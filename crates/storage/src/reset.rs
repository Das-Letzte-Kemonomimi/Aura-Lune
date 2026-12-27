//! Emptying one part of the listener's data, or all of it, and preparing a rebuild of the library.

use crate::backup::BackupPart;
use crate::{Database, StorageError};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use std::collections::BTreeSet;

/// Where the sound goes and how it is buffered. It stays out of backups, because it fits this
/// computer only, but "back to the original sound" includes it.
const LOCAL_SOUND_SETTINGS: &[&str] = &["audio_buffer_ms", "audio_output_device", "dsp_block_size"];

async fn delete_settings(
    conn: &mut SqliteConnection,
    keys: &[&'static str],
) -> Result<(), StorageError> {
    sqlx::query("DELETE FROM app_settings WHERE key IN (SELECT value FROM json_each(?1));")
        .bind(serde_json::to_string(keys)?)
        .execute(conn)
        .await?;
    Ok(())
}

async fn restore_default_themes(conn: &mut SqliteConnection) -> Result<(), StorageError> {
    for theme in domain::default_themes() {
        Database::save_theme_conn(conn, &theme).await?;
    }
    sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('active_theme_id', ?1);")
        .bind(domain::DEFAULT_THEME_ID)
        .execute(conn)
        .await?;
    Ok(())
}

/// Removes everything a part holds, also what still waits for a scan.
pub(crate) async fn reset_part_conn(
    conn: &mut SqliteConnection,
    part: BackupPart,
) -> Result<(), StorageError> {
    let statements: &[&'static str] = match part {
        BackupPart::Settings => &[],
        BackupPart::Sound => &[
            "DELETE FROM dsp_presets;",
            "DELETE FROM device_sound_profiles;",
            "DELETE FROM app_settings WHERE key = 'sound_profile_device';",
        ],
        BackupPart::Themes => &["DELETE FROM themes;"],
        BackupPart::Playlists => &["DELETE FROM playlists;", "DELETE FROM smart_playlists;"],
        BackupPart::Favourites => &[
            "UPDATE tracks SET is_favorite = 0, rating = 0 WHERE is_favorite = 1 OR rating > 0;",
            "DELETE FROM playback_bookmarks;",
            "DELETE FROM track_bookmarks;",
            "DELETE FROM artist_aliases;",
        ],
        BackupPart::Plays => &[
            "DELETE FROM play_events;",
            "UPDATE tracks SET play_count = 0, total_play_time_ms = 0, last_played_at = NULL
             WHERE play_count > 0 OR total_play_time_ms > 0 OR last_played_at IS NOT NULL;",
        ],
    };
    for statement in statements {
        sqlx::query(*statement).execute(&mut *conn).await?;
    }
    delete_settings(conn, crate::backup::settings_of_part(part)).await?;
    sqlx::query("DELETE FROM pending_restores WHERE part = ?1;")
        .bind(part.as_str())
        .execute(&mut *conn)
        .await?;
    if part == BackupPart::Themes {
        restore_default_themes(conn).await?;
    }
    Ok(())
}

/// Everything except stem projects (`stem_projects` and what belongs to them) and the list of
/// downloaded models (`ai_models`). Rows that refer to a track or an album go with it.
const RESET_EVERYTHING: &[&str] = &[
    "DELETE FROM playlists;",
    "DELETE FROM smart_playlists;",
    "DELETE FROM pending_restores;",
    "DELETE FROM artist_aliases;",
    "DELETE FROM tracks;",
    "DELETE FROM albums;",
    "DELETE FROM artists;",
    "DELETE FROM discord_cover_lookups;",
    "DELETE FROM queue_state;",
    "DELETE FROM dsp_presets;",
    "DELETE FROM device_sound_profiles;",
    "DELETE FROM themes;",
    "DELETE FROM app_settings;",
];

/// What the app looked up by itself. The rest of it is [`AnalysisKind`].
const CLEAR_LOOKUPS: &[&str] = &[
    "DELETE FROM track_credits;",
    "DELETE FROM cover_lookup_attempts;",
    "DELETE FROM discord_cover_lookups;",
];

/// Something the app works out from the sound of a song and can work out again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisKind {
    /// Waveforms, and where a song is silent.
    Waveforms,
    /// Songs whose tempo or key could not be found. Known values stay: nothing says whether one
    /// was measured, comes from the tags or was set by the listener.
    TempoKey,
    /// Chords and notes. Chords the listener corrected stay.
    Harmony,
    /// What similar songs are found by.
    Sound,
}

impl AnalysisKind {
    pub const ALL: [Self; 4] = [Self::Waveforms, Self::TempoKey, Self::Harmony, Self::Sound];

    fn clear(self) -> &'static [&'static str] {
        match self {
            Self::Waveforms => &[
                "DELETE FROM track_waveforms;",
                "DELETE FROM track_silence_bounds;",
            ],
            Self::TempoKey => &["DELETE FROM tempo_key_attempts;"],
            Self::Harmony => &[
                "DELETE FROM track_transcriptions;",
                "DELETE FROM track_chords WHERE TRIM(COALESCE(user_overrides_json, '')) IN ('', '[]', '{}');",
            ],
            Self::Sound => &["DELETE FROM track_embeddings;"],
        }
    }
}

async fn clear_analysis_conn(
    conn: &mut SqliteConnection,
    kinds: impl IntoIterator<Item = AnalysisKind>,
) -> Result<(), StorageError> {
    for statement in kinds.into_iter().flat_map(AnalysisKind::clear) {
        sqlx::query(*statement).execute(&mut *conn).await?;
    }
    Ok(())
}

impl Database {
    /// Empties one part. Artists that were merged by hand come apart at the next
    /// [`Database::reconcile_library`].
    pub async fn reset_part(&self, part: BackupPart) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        reset_part_conn(&mut tx, part).await?;
        if part == BackupPart::Sound {
            delete_settings(&mut tx, LOCAL_SOUND_SETTINGS).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Makes the database as good as new. The rows are deleted, not the file, so a new song never
    /// gets the id of an old one, which a stem project may still name.
    pub async fn reset_everything(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for statement in RESET_EVERYTHING {
            sqlx::query(*statement).execute(&mut *tx).await?;
        }
        restore_default_themes(&mut tx).await?;
        tx.commit().await?;
        self.sounds.clear().await;
        Ok(())
    }

    /// Forgets album covers, credits and analysis results, so that a full refresh finds them anew.
    /// The songs keep their rows, and with them everything the listener gave them. Returns the
    /// covers that were in use, for [`Database::fill_album_covers`].
    pub async fn clear_derived_data(&self) -> Result<Vec<(i64, String)>, StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let covers = sqlx::query_as(
            "SELECT id, cover_path FROM albums WHERE COALESCE(cover_path, '') != '';",
        )
        .fetch_all(&mut *tx)
        .await?;
        for statement in CLEAR_LOOKUPS {
            sqlx::query(*statement).execute(&mut *tx).await?;
        }
        clear_analysis_conn(&mut tx, AnalysisKind::ALL).await?;
        sqlx::query("UPDATE albums SET cover_path = NULL, remote_cover_url = NULL;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.sounds.clear().await;
        Ok(covers)
    }

    /// Forgets the results of these analyses, so that they are worked out again.
    pub async fn clear_analysis(&self, kinds: &BTreeSet<AnalysisKind>) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        clear_analysis_conn(&mut tx, kinds.iter().copied()).await?;
        tx.commit().await?;
        if kinds.contains(&AnalysisKind::Sound) {
            self.sounds.clear().await;
        }
        Ok(())
    }

    /// Gives albums that have no cover the one they are paired with.
    pub async fn fill_album_covers(&self, covers: &[(i64, String)]) -> Result<(), StorageError> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for (album_id, cover_path) in covers {
            sqlx::query(
                "UPDATE albums SET cover_path = ?2 WHERE id = ?1 AND COALESCE(cover_path, '') = '';",
            )
            .bind(album_id)
            .bind(cover_path)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
