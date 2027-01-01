//! Commands that change what is in the queue.

use super::*;
use crate::commands::library_refresh::validate_library_folder;
use crate::commands::paths::is_web_url;
use audio_engine::AudioEngine;
use std::path::Path;
use std::time::Duration;

/// Where to start a track, unless at its beginning.
fn start_position(ms: Option<u64>) -> Option<Duration> {
    ms.filter(|&ms| ms > 0).map(Duration::from_millis)
}

/// Changes the queue when its turn comes, and saves it.
pub(crate) async fn edit_queue(
    state: &AppState,
    edit: impl FnOnce(&AudioEngine) -> QueueMutationAck + Send + 'static,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| {
            let ack = edit(&state.engine);
            persist_queue_state(state);
            ack
        })
        .await
}

#[tauri::command]
pub async fn set_queue(
    items: Vec<QueueItem>,
    start_index: Option<usize>,
    start_position_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    info!("Tauri command: set_queue ({} tracks)", items.len());
    let start = start_position(start_position_ms);
    state
        .try_blocking(move |state| {
            let active = state
                .engine
                .set_queue_with_position(items, start_index, start)?;
            after_track_switch(state, active.as_ref(), true);
            Ok::<_, CommandError>(active)
        })
        .await
}

/// Atomically appends `items` to the end of the queue without resetting shuffle history
/// and starts playing `offset` inside the appended slice (optionally at `start_position_ms`).
#[tauri::command]
pub async fn extend_and_play_queue(
    items: Vec<QueueItem>,
    offset: usize,
    start_position_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    info!(
        "Tauri command: extend_and_play_queue ({} tracks, offset {offset})",
        items.len()
    );
    let start = start_position(start_position_ms);
    state
        .try_blocking(move |state| {
            let active = state.engine.append_and_play(items, offset, start)?;
            after_track_switch(state, active.as_ref(), true);
            Ok::<_, CommandError>(active)
        })
        .await
}

/// Appends multiple `QueueItem`s to the queue in a single IPC call and returns the mutation ack.
#[tauri::command]
pub async fn add_items_to_queue(
    items: Vec<QueueItem>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: add_items_to_queue ({} items)", items.len());
    edit_queue(&state, |engine| {
        engine.extend_queue(items);
        engine.queue_ack()
    })
    .await
}

#[tauri::command]
pub async fn add_to_queue(
    item: QueueItem,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: add_to_queue('{}')", item.title);
    edit_queue(&state, |engine| engine.add_to_queue(item)).await
}

/// How far the folders of one call are searched.
pub struct FolderLimits {
    /// Files and folders looked at, whatever they are.
    pub entries: usize,
    /// Audio files found.
    pub tracks: usize,
}

const QUEUE_FOLDER_LIMITS: FolderLimits = FolderLimits {
    entries: 200_000,
    tracks: 10_000,
};

/// Turns what is added to the queue into playable addresses: a folder becomes the audio files
/// anywhere inside it, web addresses stay, and missing or other files are left out. Folders that
/// go over `limits` together are refused, never cut short; files sent one by one have no limit.
/// Blocking.
pub fn expand_queue_uris(
    uris: Vec<String>,
    limits: &FolderLimits,
) -> Result<Vec<String>, CommandError> {
    let is_audio = library::LibraryScanner::is_supported_audio_extension;
    let mut files = Vec::with_capacity(uris.len());
    let mut entries = 0;
    let mut tracks = 0;
    for uri in uris {
        let path = Path::new(&uri);
        if !path.is_dir() {
            if is_web_url(&uri) || (is_audio(path) && path.is_file()) {
                files.push(uri);
            }
            continue;
        }

        let folder = validate_library_folder(path)
            .map_err(|e| e.context("Cannot add this folder to the queue"))?;
        // A download's staging folder holds unfinished files.
        let walk = walkdir::WalkDir::new(&folder)
            .min_depth(1)
            .into_iter()
            .filter_entry(|entry| !domain::paths::is_download_staging_name(entry.file_name()));
        for entry in walk {
            entries += 1;
            if entries > limits.entries {
                return Err(folder_too_large(&folder));
            }
            let Ok(entry) = entry else {
                continue;
            };
            let found = entry.path();
            if !is_audio(found) || !found.is_file() {
                continue;
            }
            tracks += 1;
            if tracks > limits.tracks {
                return Err(folder_too_large(&folder));
            }
            files.push(found.to_string_lossy().into_owned());
        }
    }
    Ok(files)
}

fn folder_too_large(folder: &Path) -> CommandError {
    CommandError::validation(format!(
        "This folder holds too many files to add to the queue: {}",
        folder.display()
    ))
}

/// Adds many URI paths to the queue at once, without sequential round-trips
/// to SQLite. Persisting runs once after all items are added.
#[tauri::command]
pub async fn add_uris_to_queue(
    uris: Vec<String>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    info!("Tauri command: add_uris_to_queue({} paths)", uris.len());
    if uris.is_empty() {
        return Ok(0);
    }

    // Walking folders blocks, so it runs off the Tokio threads.
    let resolved_files =
        tokio::task::spawn_blocking(move || expand_queue_uris(uris, &QUEUE_FOLDER_LIMITS))
            .await??;

    if resolved_files.is_empty() {
        return Ok(0);
    }

    let matched = state.db.get_tracks_with_album_by_paths(&resolved_files);
    let matched = matched.await.unwrap_or_default();
    let items: Vec<QueueItem> = resolved_files
        .into_iter()
        .map(|uri| match matched.get(&uri) {
            Some((track, album_title)) => library_queue_item(track, album_title.clone()),
            None => QueueItem {
                id: new_queue_item_id("drop"),
                track_id: None,
                title: Path::new(&uri)
                    .file_stem()
                    .and_then(|name| name.to_str())
                    .unwrap_or(&uri)
                    .to_string(),
                uri,
                artist: String::new(),
                album: None,
                duration_ms: 0,
            },
        })
        .collect();

    let added = items.len();
    edit_queue(&state, |engine| {
        engine.extend_queue(items);
        engine.queue_ack()
    })
    .await?;
    Ok(added)
}

#[tauri::command]
pub async fn add_next_to_queue(
    item: QueueItem,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: add_next_to_queue('{}')", item.title);
    edit_queue(&state, |engine| engine.add_next_to_queue(item)).await
}

#[tauri::command]
pub async fn remove_from_queue(
    id: String,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: remove_from_queue('{id}')");
    edit_queue(&state, move |engine| engine.remove_from_queue_ack(&id)).await
}

#[tauri::command]
pub async fn remove_queue_items(
    ids: HashSet<String>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: remove_queue_items({} ids)", ids.len());
    edit_queue(&state, move |engine| engine.remove_items_from_queue(&ids)).await
}

#[tauri::command]
pub async fn reorder_queue(
    from_idx: usize,
    to_idx: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: reorder_queue({from_idx} -> {to_idx})");
    edit_queue(&state, move |engine| {
        engine.move_in_queue_ack(from_idx, to_idx)
    })
    .await
}

#[tauri::command]
pub async fn move_queue_items(
    from_indices: Vec<usize>,
    insert_slot: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!(
        "Tauri command: move_queue_items({} items -> slot {insert_slot})",
        from_indices.len()
    );
    edit_queue(&state, move |engine| {
        engine.move_items_in_queue(&from_indices, insert_slot)
    })
    .await
}

#[tauri::command]
pub async fn move_shuffle_items(
    from_positions: Vec<usize>,
    insert_slot: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!(
        "Tauri command: move_shuffle_items({} positions -> slot {insert_slot})",
        from_positions.len()
    );
    edit_queue(&state, move |engine| {
        engine.move_shuffle_items_in_queue(&from_positions, insert_slot)
    })
    .await
}

#[tauri::command]
pub async fn cleanup_queue(
    action: QueueCleanupAction,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: cleanup_queue({action:?})");
    edit_queue(&state, move |engine| engine.cleanup_queue(action)).await
}

#[tauri::command]
pub async fn clear_queue(state: State<'_, AppState>) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: clear_queue()");
    let ack = edit_queue(&state, AudioEngine::clear_queue).await?;
    state.session_saver.request_save();
    Ok(ack)
}

/// Puts `items` back as the queue without loading or restarting anything (undo for clear and
/// remove). The song that is playing keeps playing and keeps its row when it is among `items`.
#[tauri::command]
pub async fn restore_queue_items(
    items: Vec<QueueItem>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    info!("Tauri command: restore_queue_items({} items)", items.len());
    edit_queue(&state, |engine| engine.restore_queue_items(items)).await
}
