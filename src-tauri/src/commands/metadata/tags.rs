//! Reading and writing embedded audio file tags synced with SQLite.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::{AudioEngine, TrackMetadataFullDto};
use std::sync::Arc;
use storage::Database;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn get_track_metadata(path: String) -> Result<TrackMetadataFullDto, CommandError> {
    tokio::task::spawn_blocking(move || {
        let resolved = super::super::paths::ensure_readable(
            &audio_engine::uri::local_path(&path),
            super::super::paths::AUDIO_EXTENSIONS,
        )?;
        audio_engine::read_track_metadata(&resolved.to_string_lossy()).map_err(CommandError::from)
    })
    .await?
}

/// Writes edited tags to the file of a track and then to the library, which keeps the old ones when
/// the file cannot be written.
///
/// Tags are written only to the file the library knows under this `track_id`: the UI cannot point
/// at any other file. `path` has to name the same one.
pub async fn save_track_tags(
    db: &Database,
    engine: &Arc<AudioEngine>,
    track_id: i64,
    path: &str,
    meta: TrackMetadataFullDto,
) -> Result<(), CommandError> {
    let track = db
        .get_track_by_id(track_id)
        .await?
        .ok_or_else(|| CommandError::not_found(format!("Track with ID {track_id} not found")))?;
    let library_path = audio_engine::uri::local_path(&track.path);
    if library_path != audio_engine::uri::local_path(path) {
        return Err(CommandError::validation(
            "The file path does not match the track in the library",
        ));
    }

    // 1. Write to the physical audio file through lofty (releasing GStreamer's handle on Windows).
    let meta_for_file = meta.clone();
    let engine_for_write = engine.clone();
    tokio::task::spawn_blocking(move || {
        let resolved = super::super::paths::ensure_readable(
            &library_path,
            super::super::paths::AUDIO_EXTENSIONS,
        )?;
        let handle_guard =
            super::super::paths::release_engine_handle_if_needed(&engine_for_write, &resolved);
        let write_res =
            audio_engine::write_track_metadata(&resolved.to_string_lossy(), &meta_for_file)
                .map_err(CommandError::from);
        if let Some(guard) = handle_guard {
            guard.restore(&engine_for_write, None);
        }
        write_res
    })
    .await??;

    // 2. Update in the SQLite database
    db.update_track_metadata(
        track_id,
        &storage::TrackMetadataUpdate {
            title: &meta.title,
            artist: &meta.artist,
            album_artist: meta.album_artist.as_deref(),
            track_no: meta.track_no.map(i64::from),
            disc_no: meta.disc_no.map(i64::from),
            album_title: meta.album.as_deref(),
            year: meta.year.map(i64::from),
            genre: meta.genre.as_deref(),
            composer: meta.composer.as_deref(),
        },
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn update_track_metadata(
    track_id: i64,
    path: String,
    meta: TrackMetadataFullDto,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    save_track_tags(&state.db, &state.engine, track_id, &path, meta).await?;
    crate::commands::library_refresh::regroup_library(&state).await;

    let _ = app.emit(
        crate::commands::library::LIBRARY_TAGS_REFRESHED_EVENT,
        1usize,
    );

    Ok(())
}
