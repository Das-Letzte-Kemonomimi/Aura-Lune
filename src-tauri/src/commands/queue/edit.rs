//! Commands that change what is in the queue.

use super::*;

#[tauri::command]
pub async fn set_queue(
    items: Vec<QueueItem>,
    start_index: Option<usize>,
    start_position_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        info!("Tauri command: set_queue ({} tracks)", items.len());
        let start_pos = start_position_ms
            .filter(|&ms| ms > 0)
            .map(std::time::Duration::from_millis);
        let active = state
            .engine
            .set_queue_with_position(items, start_index, start_pos)?;
        after_track_switch(&state, active.as_ref(), true);
        Ok(active)
    })
    .await?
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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        info!(
            "Tauri command: extend_and_play_queue ({} tracks, offset {})",
            items.len(),
            offset
        );
        let start_pos = start_position_ms
            .filter(|&ms| ms > 0)
            .map(std::time::Duration::from_millis);
        let active = state.engine.append_and_play(items, offset, start_pos)?;
        after_track_switch(&state, active.as_ref(), true);
        Ok(active)
    })
    .await?
}

/// Appends multiple `QueueItem`s to the queue in a single IPC call and returns the mutation ack.
#[tauri::command]
pub async fn add_items_to_queue(
    items: Vec<QueueItem>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: add_items_to_queue ({} items)", items.len());
            state.engine.extend_queue(items);
            let ack = state.engine.queue_ack();
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn add_to_queue(
    item: QueueItem,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: add_to_queue('{}')", item.title);
            let ack = state.engine.add_to_queue(item);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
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

    // Expand folders recursively and collect only audio files (walking directories
    // blocks, so it runs off the Tokio threads).
    let resolved_files = tokio::task::spawn_blocking(move || {
        let mut resolved_files = Vec::new();
        for uri in uris {
            let path = std::path::Path::new(&uri);
            if path.is_dir() {
                for entry in walkdir::WalkDir::new(path)
                    .into_iter()
                    .filter_map(|e| e.ok())
                {
                    let p = entry.path();
                    if p.is_file() && library::LibraryScanner::is_supported_audio_extension(p) {
                        resolved_files.push(p.to_string_lossy().to_string());
                    }
                }
            } else if (path.is_file()
                && library::LibraryScanner::is_supported_audio_extension(path))
                || uri.starts_with("http://")
                || uri.starts_with("https://")
            {
                resolved_files.push(uri);
            }
        }
        resolved_files
    })
    .await?;

    if resolved_files.is_empty() {
        return Ok(0);
    }

    let db = state.db.clone();
    let matched = db
        .get_tracks_with_album_by_paths(&resolved_files)
        .await
        .unwrap_or_default();

    let mut items = Vec::with_capacity(resolved_files.len());
    for uri in &resolved_files {
        let item = if let Some((track, album_title)) = matched.get(uri) {
            library_queue_item(track, album_title.clone())
        } else {
            let title = std::path::Path::new(uri)
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or(uri)
                .to_string();
            QueueItem {
                id: new_queue_item_id("drop"),
                track_id: None,
                uri: uri.to_string(),
                title,
                artist: String::new(),
                album: None,
                duration_ms: 0,
            }
        };
        items.push(item);
    }

    state
        .run_in_order(move |state| -> Result<usize, CommandError> {
            let added = items.len();
            state.engine.extend_queue(items);
            // Save the queue state only once, after all items are added
            persist_queue_state(state);
            Ok(added)
        })
        .await?
}

#[tauri::command]
pub async fn add_next_to_queue(
    item: QueueItem,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: add_next_to_queue('{}')", item.title);
            let ack = state.engine.add_next_to_queue(item);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn remove_from_queue(
    id: String,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: remove_from_queue('{}')", id);
            let ack = state.engine.remove_from_queue_ack(&id);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn remove_queue_items(
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: remove_queue_items({} ids)", ids.len());
            let id_set: HashSet<String> = ids.into_iter().collect();
            let ack = state.engine.remove_items_from_queue(&id_set);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn reorder_queue(
    from_idx: usize,
    to_idx: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: reorder_queue({} -> {})", from_idx, to_idx);
            let ack = state.engine.move_in_queue_ack(from_idx, to_idx);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn move_queue_items(
    from_indices: Vec<usize>,
    insert_slot: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!(
                "Tauri command: move_queue_items({} items -> slot {})",
                from_indices.len(),
                insert_slot
            );
            let ack = state.engine.move_items_in_queue(&from_indices, insert_slot);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn move_shuffle_items(
    from_positions: Vec<usize>,
    insert_slot: usize,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!(
                "Tauri command: move_shuffle_items({} positions -> slot {})",
                from_positions.len(),
                insert_slot
            );
            let ack = state
                .engine
                .move_shuffle_items_in_queue(&from_positions, insert_slot);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn cleanup_queue(
    action: QueueCleanupAction,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: cleanup_queue({:?})", action);
            let ack = state.engine.cleanup_queue(action);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}

#[tauri::command]
pub async fn clear_queue(state: State<'_, AppState>) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: clear_queue()");
            let ack = state.engine.clear_queue();
            persist_queue_state(state);
            state.session_saver.request_save();
            Ok(ack)
        })
        .await?
}

/// Puts `items` back as the queue without loading or restarting anything (undo for clear and
/// remove). The song that is playing keeps playing and keeps its row when it is among `items`.
#[tauri::command]
pub async fn restore_queue_items(
    items: Vec<QueueItem>,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueMutationAck, CommandError> {
            info!("Tauri command: restore_queue_items({} items)", items.len());
            let ack = state.engine.restore_queue_items(items);
            persist_queue_state(state);
            Ok(ack)
        })
        .await?
}
