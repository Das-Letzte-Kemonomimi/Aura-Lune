use super::error::CommandError;
use crate::AppState;
use domain::renamer::{
    format_pattern_for_track, resolve_renamed_path, validate_rename_target, RenamePreviewItem,
    RenamerTrackInfo,
};
use std::fs;
use tauri::State;
use tracing::warn;

#[tauri::command]
pub async fn preview_rename_tracks(
    pattern: String,
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<RenamePreviewItem>, CommandError> {
    let tracks_by_id = state
        .db
        .get_tracks_with_album_by_ids(&track_ids)
        .await
        .unwrap_or_default();
    let mut items = Vec::new();
    for id in track_ids {
        if let Some((track, album_title)) = tracks_by_id.get(&id) {
            let ext = std::path::Path::new(&track.path)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or(&track.format);

            let info = RenamerTrackInfo {
                title: &track.title,
                artist: &track.artist,
                album_artist: track.album_artist.as_deref(),
                album: album_title.as_deref(),
                track_no: track.track_no,
                disc_no: track.disc_no,
                ext,
            };

            let formatted = format_pattern_for_track(&pattern, &info);

            match resolve_renamed_path(&track.path, &formatted) {
                Ok(new_path) => {
                    let new_path_str = new_path.to_string_lossy().to_string();
                    let will_overwrite = new_path_str != track.path
                        && tokio::fs::try_exists(&new_path).await.unwrap_or(false);
                    items.push(RenamePreviewItem {
                        track_id: track.id,
                        old_path: track.path.clone(),
                        new_path: new_path_str,
                        will_overwrite,
                        is_valid: true,
                        error: None,
                    });
                }
                Err(err) => {
                    items.push(RenamePreviewItem {
                        track_id: track.id,
                        old_path: track.path.clone(),
                        new_path: String::new(),
                        will_overwrite: false,
                        is_valid: false,
                        error: Some(err.to_string()),
                    });
                }
            }
        }
    }
    Ok(items)
}

/// Renames files.
///
/// Every target path is validated again (it must be in the source file's directory,
/// without `..` or absolute paths). Existing files are overwritten only with
/// `allow_overwrite = true` (the user confirmed overwriting in the preview).
/// Returns the number of renamed files.
#[tauri::command]
pub async fn execute_rename_tracks(
    items: Vec<(i64, String)>,
    allow_overwrite: Option<bool>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let allow_overwrite = allow_overwrite.unwrap_or(false);
    // A library refresh running between the rename and the database update would see the old
    // file as deleted and the new one as another track.
    let _library = state.library_job.lock.lock().await;
    let mut renamed_count = 0;
    for (track_id, target_path) in items {
        let Ok(Some(track)) = state.db.get_track_by_id(track_id).await else {
            continue;
        };
        if track.path == target_path {
            continue;
        }
        let new_p = match validate_rename_target(&track.path, &target_path) {
            Ok(p) => p,
            Err(e) => {
                warn!("Rejected rename {} -> {}: {}", track.path, target_path, e);
                continue;
            }
        };
        if !domain::paths::has_allowed_extension(&new_p, super::paths::AUDIO_EXTENSIONS) {
            warn!(
                "Rejected rename {} -> {}: unsupported audio extension",
                track.path, target_path
            );
            continue;
        }
        let old_p = std::path::PathBuf::from(&track.path);
        let engine_for_rename = state.engine.clone();
        let renamed =
            tokio::task::spawn_blocking(move || -> std::io::Result<Option<std::path::PathBuf>> {
                let Some(old_parent) = old_p.parent() else {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        "Source track has no parent directory",
                    ));
                };
                let old_parent_canon =
                    domain::paths::strip_verbatim_prefix(old_parent.canonicalize()?);
                let resolved_new = super::paths::ensure_writable(&new_p).map_err(|e| {
                    std::io::Error::new(std::io::ErrorKind::PermissionDenied, e.message)
                })?;
                if !resolved_new.starts_with(&old_parent_canon) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "Target path escapes the source folder via symlink",
                    ));
                }
                match fs::symlink_metadata(&resolved_new) {
                    Ok(meta) => {
                        if meta.file_type().is_symlink() {
                            return Err(std::io::Error::new(
                                std::io::ErrorKind::PermissionDenied,
                                "Refusing to overwrite a symlink target",
                            ));
                        }
                        if !allow_overwrite {
                            warn!(
                                "Skipped {}: the target file already exists",
                                resolved_new.display()
                            );
                            return Ok(None);
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
                if let Some(parent) = resolved_new.parent() {
                    fs::create_dir_all(parent)?;
                }
                let handle_guard =
                    super::paths::release_engine_handle_if_needed(&engine_for_rename, &old_p);
                let rename_res = fs::rename(&old_p, &resolved_new);
                if let Some(guard) = handle_guard {
                    let target_after = if rename_res.is_ok() {
                        Some(resolved_new.as_path())
                    } else {
                        None
                    };
                    guard.restore(&engine_for_rename, target_after);
                }
                rename_res?;
                Ok(Some(resolved_new))
            })
            .await?;

        match renamed {
            Ok(Some(new_p)) => {
                let new_path_str = new_p.to_string_lossy().to_string();
                if let Err(e) = state.db.update_track_path(track_id, &new_path_str).await {
                    warn!("Failed to update the track path {}: {}", track_id, e);
                }
                renamed_count += 1;
            }
            Ok(None) => {}
            Err(e) => warn!("Rename error {}: {}", track.path, e),
        }
    }
    Ok(renamed_count)
}
