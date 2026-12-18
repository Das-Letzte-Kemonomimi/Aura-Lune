//! Full profile backup export and import (DSP presets, themes, playlists, smart playlists).

use super::super::error::CommandError;
use crate::commands::playlists::PlaylistExportDto;
use crate::AppState;
use domain::smart_playlist::SmartRules;
use domain::Theme;
use serde::{Deserialize, Serialize};
use storage::{Database, DspPresetRecord};
use tauri::{Manager, State};
use tracing::{info, warn};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileBackupDto {
    pub version: String,
    pub exported_at_timestamp: u64,
    pub dsp_presets: Vec<DspPresetRecord>,
    pub themes: Vec<Theme>,
    pub playlists: Vec<PlaylistExportDto>,
    /// Missing from backups made by older versions.
    #[serde(default)]
    pub smart_playlists: Vec<SmartPlaylistExportDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmartPlaylistExportDto {
    pub name: String,
    pub rules: SmartRules,
}

pub async fn export_smart_playlists(
    db: &Database,
) -> Result<Vec<SmartPlaylistExportDto>, CommandError> {
    let playlists = db.list_smart_playlists().await?;
    Ok(playlists
        .into_iter()
        .map(|p| SmartPlaylistExportDto {
            name: p.name,
            rules: p.rules,
        })
        .collect())
}

/// Adds the smart playlists of a backup and returns how many were added. One whose name is
/// already taken is left as it is.
pub async fn restore_smart_playlists(db: &Database, playlists: &[SmartPlaylistExportDto]) -> usize {
    let mut restored = 0;
    for playlist in playlists {
        match db
            .save_smart_playlist(None, &playlist.name, &playlist.rules)
            .await
        {
            Ok(_) => restored += 1,
            Err(e) => warn!("Skipped smart playlist '{}': {e}", playlist.name),
        }
    }
    restored
}

#[tauri::command]
pub async fn export_profile_backup(
    export_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: export_profile_backup");
    let destination = export_path
        .as_deref()
        .map(|p| super::super::paths::ensure_writable(std::path::Path::new(p)))
        .transpose()?;

    let presets = state.db.list_dsp_presets().await?;
    let themes = state.db.list_themes().await?;
    let playlists = state.db.list_playlists().await?;

    let mut playlist_exports = Vec::new();
    for pl in playlists {
        let tracks = state.db.get_playlist_tracks(pl.id).await?;
        let track_paths: Vec<String> = tracks.into_iter().map(|t| t.path).collect();
        playlist_exports.push(PlaylistExportDto {
            name: pl.name,
            track_paths,
            description: pl.description,
            pinned: pl.pinned,
        });
    }

    let now_ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let backup = ProfileBackupDto {
        version: env!("CARGO_PKG_VERSION").to_string(),
        exported_at_timestamp: now_ts,
        dsp_presets: presets,
        themes,
        playlists: playlist_exports,
        smart_playlists: export_smart_playlists(&state.db).await?,
    };

    let json = serde_json::to_string_pretty(&backup)
        .map_err(|e| CommandError::from(e).context("Failed to serialise the profile backup"))?;

    if let Some(dest) = destination {
        tokio::fs::write(&dest, &json)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to write the backup file"))?;
        Ok(format!("Saved the profile backup to: {}", dest.display()))
    } else {
        Ok(json)
    }
}

#[tauri::command]
pub async fn import_profile_backup(
    file_path_or_json: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: import_profile_backup");
    let json_content = if file_path_or_json.trim().starts_with('{') {
        file_path_or_json
    } else {
        let resolved = super::super::paths::ensure_readable(
            std::path::Path::new(&file_path_or_json),
            &["json"],
        )?;
        tokio::fs::read_to_string(&resolved)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to read the backup file"))?
    };

    let backup: ProfileBackupDto = serde_json::from_str(&json_content)
        .map_err(|e| CommandError::from(e).context("Invalid profile backup JSON format"))?;

    let data_dir = app.path().app_data_dir()?;
    let mut normalized_themes = Vec::with_capacity(backup.themes.len());
    for mut theme in backup.themes {
        if let Err(e) = theme.validate() {
            warn!(
                "Skipped invalid theme '{}' from the profile backup: {}",
                theme.id, e
            );
            continue;
        }
        if theme
            .background_ref
            .as_deref()
            .is_some_and(|r| r.trim().starts_with("data:"))
        {
            let dir = data_dir.clone();
            let bg = theme.background_ref.take();
            match tokio::task::spawn_blocking(move || {
                crate::commands::themes::normalize_background_ref_for_storage(&dir, bg)
            })
            .await?
            {
                Ok(url) => theme.background_ref = url,
                Err(e) => {
                    warn!(
                        "Failed to store wallpaper for imported theme '{}': {}",
                        theme.id, e
                    );
                }
            }
        }
        normalized_themes.push(theme);
    }

    let all_playlist_paths: Vec<String> = backup
        .playlists
        .iter()
        .flat_map(|pl| pl.track_paths.iter().cloned())
        .collect();
    let track_id_map = state
        .db
        .find_track_ids_by_paths_or_uris(&all_playlist_paths)
        .await
        .unwrap_or_default();

    let playlists_with_ids: Vec<(String, String, bool, Vec<i64>)> = backup
        .playlists
        .into_iter()
        .map(|pl| {
            let ids = pl
                .track_paths
                .into_iter()
                .filter_map(|p| track_id_map.get(&p).copied())
                .collect();
            (pl.name, pl.description, pl.pinned, ids)
        })
        .collect();

    let preset_refs: Vec<(&str, &str, f64, f64, f64)> = backup
        .dsp_presets
        .iter()
        .map(|p| {
            (
                p.name.as_str(),
                p.engine.as_str(),
                p.pitch_semitones,
                p.tempo_ratio,
                p.rate_ratio,
            )
        })
        .collect();

    let (restored_presets, restored_themes, restored_playlists) = state
        .db
        .import_profile_entries(&preset_refs, &normalized_themes, &playlists_with_ids)
        .await?;
    let restored_smart = restore_smart_playlists(&state.db, &backup.smart_playlists).await;

    Ok(format!(
        "Restored the profile (backup version: {}): {} DSP presets, {} themes, {} playlists, {} smart playlists.",
        backup.version, restored_presets, restored_themes, restored_playlists, restored_smart
    ))
}
