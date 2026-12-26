use super::error::CommandError;
use super::library_files::{LibraryFiles, is_library_file};
use crate::AppState;
use audio_engine::AudioEngine;
use domain::renamer::{
    RenamePreviewItem, RenamerTrackInfo, format_pattern_for_track, resolve_renamed_path,
    validate_rename_target,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use storage::{Database, TrackRecord};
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

/// Follows the links in `new` and makes sure that it stays in the folder of `old`.
fn resolve_target(old: &Path, new: &Path, is_case_only: bool) -> Result<PathBuf, CommandError> {
    let folder = old
        .parent()
        .ok_or_else(|| CommandError::validation("The song has no parent directory"))?;
    let folder = domain::paths::strip_verbatim_prefix(folder.canonicalize()?);
    let resolved = super::paths::ensure_writable(new)?;
    if !resolved.starts_with(&folder) {
        return Err(CommandError::validation(
            "The target path leaves the song's folder through a link",
        ));
    }
    if !is_case_only {
        return Ok(resolved);
    }
    // On case-insensitive file systems (NTFS) the resolved path has the old capitals, which would
    // undo the rename.
    let name = new
        .file_name()
        .ok_or_else(|| CommandError::validation("The target path has no file name"))?;
    Ok(folder.join(name))
}

/// Moves `old` to `new`, which [`resolve_target`] returned.
fn move_file(
    old: &Path,
    new: &Path,
    may_replace: bool,
    engine: &AudioEngine,
) -> Result<(), CommandError> {
    match fs::symlink_metadata(new) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(CommandError::validation("The target is a link"));
        }
        Ok(_) if !may_replace => {
            return Err(CommandError::validation("The target file already exists"));
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    if let Some(parent) = new.parent() {
        fs::create_dir_all(parent)?;
    }
    let handle_guard = super::paths::release_engine_handle_if_needed(engine, old);
    let renamed = fs::rename(old, new);
    if let Some(guard) = handle_guard {
        guard.restore(engine, renamed.is_ok().then_some(new));
    }
    Ok(renamed?)
}

/// Renames the file of one track and returns its new path.
async fn rename_track(
    db: &Database,
    engine: &Arc<AudioEngine>,
    track: &TrackRecord,
    target_path: &str,
    allow_overwrite: bool,
    files: &LibraryFiles,
) -> Result<String, CommandError> {
    let target = validate_rename_target(&track.path, target_path)?;
    if !domain::paths::has_allowed_extension(&target, super::paths::AUDIO_EXTENSIONS) {
        return Err(CommandError::validation("Unsupported audio extension"));
    }
    let spelled = target.to_string_lossy().into_owned();
    let is_case_only = is_case_only_rename(&track.path, &spelled);
    let old = PathBuf::from(&track.path);
    let resolved = {
        let old = old.clone();
        tokio::task::spawn_blocking(move || resolve_target(&old, &target, is_case_only)).await??
    };
    let new_path = resolved.to_string_lossy().into_owned();
    // Asked right before the rename: an earlier one of this batch may have freed the name.
    if is_library_file(db, files, Some(track.id), &spelled, &new_path).await? {
        return Err(CommandError::validation(
            "The target file belongs to another song of the library",
        ));
    }
    let engine = engine.clone();
    tokio::task::spawn_blocking(move || {
        move_file(&old, &resolved, allow_overwrite || is_case_only, &engine)
    })
    .await??;
    if let Err(e) = db.update_track_path(track.id, &new_path).await {
        warn!("Failed to update the track path {}: {e}", track.id);
    }
    Ok(new_path)
}

/// Renames the files of `(track id, target path)` items and returns how many it renamed. The
/// caller holds the library job lock for the whole batch.
///
/// Every target path is validated again: it must be in the source file's directory, without `..`
/// or absolute paths. With `allow_overwrite` a file that is in the way is replaced, but never one
/// of the library or of this batch, also when its name has other capitals. An item that cannot be
/// renamed is logged and does not stop the others.
pub async fn rename_tracks(
    db: &Database,
    engine: &Arc<AudioEngine>,
    items: Vec<(i64, String)>,
    allow_overwrite: bool,
) -> Result<usize, CommandError> {
    let ids: Vec<i64> = items.iter().map(|(id, _)| *id).collect();
    let mut tracks = db.get_tracks_with_album_by_ids(&ids).await?;
    let mut files = LibraryFiles::read(db).await?;
    let mut renamed = 0;
    for (track_id, target_path) in items {
        let Some((track, _)) = tracks.remove(&track_id) else {
            continue;
        };
        if track.path == target_path {
            continue;
        }
        match rename_track(db, engine, &track, &target_path, allow_overwrite, &files).await {
            Ok(new_path) => {
                files.track_moved(track_id, &new_path);
                renamed += 1;
            }
            Err(e) => warn!("Did not rename {} to {target_path}: {e}", track.path),
        }
    }
    Ok(renamed)
}
