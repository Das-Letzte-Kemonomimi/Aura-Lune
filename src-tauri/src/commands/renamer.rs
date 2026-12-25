use super::error::CommandError;
use crate::AppState;
use audio_engine::AudioEngine;
use domain::renamer::{
    RenamePreviewItem, RenamerTrackInfo, format_pattern_for_track, resolve_renamed_path,
    validate_rename_target,
};
use std::fs;
use std::sync::Arc;
use storage::Database;
use tauri::State;
use tracing::warn;

fn is_case_only_rename(a: &str, b: &str) -> bool {
    if !crate::platform::paths::REQUIRES_HANDLE_RELEASE_BEFORE_WRITE {
        return false;
    }
    let norm_a = domain::paths::strip_verbatim_prefix_str(a).replace('/', "\\");
    let norm_b = domain::paths::strip_verbatim_prefix_str(b).replace('/', "\\");
    norm_a != norm_b && norm_a.eq_ignore_ascii_case(&norm_b)
}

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
                        && !is_case_only_rename(&track.path, &new_path_str)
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
/// Existing files are overwritten only with `allow_overwrite = true` (the user confirmed
/// overwriting in the preview). Returns the number of renamed files.
#[tauri::command]
pub async fn execute_rename_tracks(
    items: Vec<(i64, String)>,
    allow_overwrite: Option<bool>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    // A library refresh running between the rename and the database update would see the old
    // file as deleted and the new one as another track.
    let _library = state.jobs.library.lock.lock().await;
    let allow_overwrite = allow_overwrite.unwrap_or(false);
    rename_tracks(&state.db, &state.engine, items, allow_overwrite).await
}

/// Renames the files of `(track id, target path)` items and returns how many it renamed. The
/// caller holds the library job lock for the whole batch.
///
/// Every target path is validated again: it must be in the source file's directory, without `..`
/// or absolute paths. An item that cannot be renamed is logged and does not stop the others.
pub async fn rename_tracks(
    db: &Database,
    engine: &Arc<AudioEngine>,
    items: Vec<(i64, String)>,
    allow_overwrite: bool,
) -> Result<usize, CommandError> {
    let ids: Vec<i64> = items.iter().map(|(id, _)| *id).collect();
    let mut tracks = db.get_tracks_with_album_by_ids(&ids).await?;
    let mut renamed_count = 0;
    for (track_id, target_path) in items {
        let Some((track, _)) = tracks.remove(&track_id) else {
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
        let engine_for_rename = engine.clone();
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
                let is_case_only =
                    is_case_only_rename(&old_p.to_string_lossy(), &new_p.to_string_lossy());
                let resolved_new = if is_case_only {
                    // On case-insensitive filesystems (NTFS), `canonicalize()` on the target
                    // returns the existing file's old casing, which would undo a case-only rename.
                    let checked = super::paths::ensure_writable(&new_p).map_err(|e| {
                        std::io::Error::new(std::io::ErrorKind::PermissionDenied, e.message)
                    })?;
                    if !checked.starts_with(&old_parent_canon) {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::PermissionDenied,
                            "Target path escapes the source folder via symlink",
                        ));
                    }
                    let Some(new_name) = new_p.file_name() else {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidInput,
                            "Target path has no file name",
                        ));
                    };
                    old_parent_canon.join(new_name)
                } else {
                    super::paths::ensure_writable(&new_p).map_err(|e| {
                        std::io::Error::new(std::io::ErrorKind::PermissionDenied, e.message)
                    })?
                };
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
                        if !allow_overwrite && !is_case_only {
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
                if let Err(e) = db.update_track_path(track_id, &new_path_str).await {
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
