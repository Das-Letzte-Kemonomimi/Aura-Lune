//! Writing the parts of a backup into this database.

use super::pending::{PlaylistSlot, TrackPayload};
use super::setting_class::settings_of_part;
use super::*;
use crate::artist_aliases::{load_aliases, merge_artists_conn};
use crate::reset::reset_part_conn;
use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError};
use domain::DomainError;
use domain::artist_credit::artist_match_key;
use sqlx::SqliteConnection;
use std::collections::BTreeSet;
use tracing::warn;

/// What happens to the data a restored part already has here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RestoreMode {
    /// Keep it and add what the backup has.
    Add,
    /// Drop it first.
    Replace,
}

/// What a restore brought back.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RestoreSummary {
    /// Songs of the backup that are in this library.
    pub songs_matched: usize,
    /// Songs that wait for a scan to find them.
    pub songs_waiting: usize,
    /// Settings, presets, playlists and themes that this version refused.
    pub skipped: usize,
}

async fn write_settings(
    conn: &mut SqliteConnection,
    part: BackupPart,
    settings: &BTreeMap<String, String>,
) -> Result<usize, StorageError> {
    let known = settings_of_part(part);
    let mut skipped = 0;
    for (key, value) in settings {
        if !known.contains(&key.as_str()) {
            warn!("Skipped the setting '{key}' of a backup");
            skipped += 1;
            continue;
        }
        sqlx::query("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?1, ?2);")
            .bind(key)
            .bind(value)
            .execute(&mut *conn)
            .await?;
    }
    Ok(skipped)
}

async fn write_sound(conn: &mut SqliteConnection, part: &SoundPart) -> Result<usize, StorageError> {
    let skipped = write_settings(conn, BackupPart::Sound, &part.settings).await?;
    for preset in &part.presets {
        Database::save_dsp_preset_conn(
            conn,
            &preset.name,
            &preset.engine,
            preset.pitch_semitones,
            preset.tempo_ratio,
            preset.rate_ratio,
        )
        .await?;
    }
    for device in &part.devices {
        sqlx::query(
            "INSERT OR REPLACE INTO device_sound_profiles (device, label, profile_json)
             VALUES (?1, ?2, ?3);",
        )
        .bind(&device.device)
        .bind(&device.label)
        .bind(serde_json::to_string(&device.profile)?)
        .execute(&mut *conn)
        .await?;
    }
    Ok(skipped)
}

async fn write_themes(
    conn: &mut SqliteConnection,
    part: &ThemesPart,
) -> Result<usize, StorageError> {
    let mut skipped = 0;
    for theme in &part.themes {
        match Database::save_theme_conn(conn, theme).await {
            Ok(()) => {}
            Err(StorageError::Domain(e)) => {
                warn!("Skipped the theme '{}' of a backup: {e}", theme.id);
                skipped += 1;
            }
            Err(e) => return Err(e),
        }
    }
    if let Some(active) = &part.active {
        sqlx::query(
            "INSERT OR REPLACE INTO app_settings (key, value)
             SELECT 'active_theme_id', id FROM themes WHERE id = ?1;",
        )
        .bind(active)
        .execute(conn)
        .await?;
    }
    Ok(skipped)
}

/// Creates the playlists that are missing and works out which places each song gets.
async fn write_playlists(
    conn: &mut SqliteConnection,
    part: &PlaylistsPart,
    slots: &mut BTreeMap<usize, Vec<PlaylistSlot>>,
) -> Result<usize, StorageError> {
    let mut skipped = 0;
    for playlist in &part.playlists {
        let name = playlist.name.trim();
        if name.is_empty() {
            skipped += 1;
            continue;
        }
        let existing: Option<i64> = sqlx::query_scalar("SELECT id FROM playlists WHERE name = ?1;")
            .bind(name)
            .fetch_optional(&mut *conn)
            .await?;
        let (playlist_id, first_position) = match existing {
            Some(id) => {
                let end: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(MAX(position) + 1, 0) FROM playlist_tracks WHERE playlist_id = ?1;",
                )
                .bind(id)
                .fetch_one(&mut *conn)
                .await?;
                sqlx::query(
                    "UPDATE playlists SET cover_path = COALESCE(cover_path, ?2) WHERE id = ?1;",
                )
                .bind(id)
                .bind(&playlist.cover)
                .execute(&mut *conn)
                .await?;
                (id, end)
            }
            None => {
                let id = sqlx::query_scalar(
                    "INSERT INTO playlists (name, description, created_at, updated_at, pinned, cover_path)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id;",
                )
                .bind(name)
                .bind(playlist.description.trim())
                .bind(playlist.created_at)
                .bind(unix_now_secs())
                .bind(i64::from(playlist.pinned))
                .bind(&playlist.cover)
                .fetch_one(&mut *conn)
                .await?;
                (id, 0)
            }
        };
        for (offset, &track) in playlist.tracks.iter().enumerate() {
            slots.entry(track).or_default().push(PlaylistSlot {
                playlist_id,
                position: first_position + offset as i64,
                only_if_missing: existing.is_some(),
            });
        }
    }
    for playlist in &part.smart_playlists {
        let name = playlist.name.trim();
        if name.is_empty() || playlist.rules.validate().is_err() {
            warn!("Skipped the smart playlist '{name}' of a backup");
            skipped += 1;
            continue;
        }
        sqlx::query("INSERT OR IGNORE INTO smart_playlists (name, rules_json) VALUES (?1, ?2);")
            .bind(name)
            .bind(serde_json::to_string(&playlist.rules)?)
            .execute(&mut *conn)
            .await?;
    }
    Ok(skipped)
}

/// Merges the artists the listener has not merged here in another way.
async fn write_merged_artists(
    conn: &mut SqliteConnection,
    merges: &[BackupArtistMerge],
) -> Result<(), StorageError> {
    let mut merged: BTreeSet<String> = load_aliases(conn)
        .await?
        .iter()
        .map(|alias| artist_match_key(&alias.alias_name))
        .collect();
    for merge in merges {
        if !merged.insert(artist_match_key(&merge.name)) {
            continue;
        }
        match merge_artists_conn(conn, &merge.name, &merge.into).await {
            Ok(()) => {}
            Err(StorageError::Domain(e)) => warn!("Skipped a merged artist of a backup: {e}"),
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

impl Database {
    /// Restores every part `contents` has, all or nothing. Songs that are not in the library wait
    /// for a scan. Merged artists show after the next [`Database::reconcile_library`].
    pub async fn restore_backup(
        &self,
        contents: &BackupContents,
        mode: RestoreMode,
    ) -> Result<RestoreSummary, StorageError> {
        let used = contents.used_tracks();
        if used
            .last()
            .is_some_and(|&index| index >= contents.tracks.len())
        {
            return Err(DomainError::Validation(
                "The backup is damaged: it refers to a song it does not contain".to_string(),
            )
            .into());
        }
        let found = self.match_backup_tracks(&contents.tracks).await?;
        let mut summary = RestoreSummary {
            songs_matched: used.iter().filter(|&&i| found[i].is_some()).count(),
            songs_waiting: used.iter().filter(|&&i| found[i].is_none()).count(),
            skipped: 0,
        };

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if mode == RestoreMode::Replace {
            for part in contents.parts() {
                reset_part_conn(&mut tx, part).await?;
            }
        }
        if let Some(settings) = &contents.settings {
            summary.skipped += write_settings(&mut tx, BackupPart::Settings, settings).await?;
        }
        if let Some(sound) = &contents.sound {
            summary.skipped += write_sound(&mut tx, sound).await?;
        }
        if let Some(themes) = &contents.themes {
            summary.skipped += write_themes(&mut tx, themes).await?;
        }

        let mut payloads: Vec<(usize, TrackPayload)> = Vec::new();
        if let Some(playlists) = &contents.playlists {
            let mut slots = BTreeMap::new();
            summary.skipped += write_playlists(&mut tx, playlists, &mut slots).await?;
            payloads.extend(
                slots
                    .into_iter()
                    .map(|(track, slots)| (track, TrackPayload::Playlists(slots))),
            );
        }
        if let Some(favourites) = &contents.favourites {
            write_merged_artists(&mut tx, &favourites.merged_artists).await?;
            payloads.extend(
                favourites
                    .tracks
                    .iter()
                    .map(|t| (t.track, TrackPayload::Favourites(t.data.clone()))),
            );
        }
        if let Some(plays) = &contents.plays {
            payloads.extend(
                plays
                    .tracks
                    .iter()
                    .map(|t| (t.track, TrackPayload::Plays(t.data.clone()))),
            );
        }
        for (track, payload) in &payloads {
            match found[*track] {
                Some(track_id) => payload.give_to(&mut tx, track_id).await?,
                None => payload.keep_for(&mut tx, &contents.tracks[*track]).await?,
            }
        }
        tx.commit().await?;
        Ok(summary)
    }
}
