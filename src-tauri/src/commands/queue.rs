use super::error::CommandError;
use crate::AppState;
use domain::queue::{LoopMode, PlaybackQueue, QueueCleanupAction, QueueItem, QueueMutationAck};
use std::collections::HashSet;
use tauri::State;
use tracing::{info, warn};

/// Unique ID for a queue item from outside the library (`<prefix>-<ms>-<counter>`).
///
/// A timestamp alone is not enough: files added in a loop (drag & drop, CLI arguments)
/// got the same ID, which broke MPRIS sync, silence trimming
/// and removing from the queue by ID.
pub fn new_queue_item_id(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{ms}-{n}")
}

/// A queue item for a library track with its own id: the same track can sit in the queue more
/// than once, and removal, highlighting and playlist origins all go by the item id.
pub fn library_queue_item(track: &storage::TrackRecord, album_title: Option<String>) -> QueueItem {
    QueueItem {
        id: new_queue_item_id(&format!("track-{}", track.id)),
        ..track.to_queue_item(album_title)
    }
}

/// Schedules a full queue save (items + cursor) — used when queue contents change.
pub fn persist_queue_state(state: &AppState) {
    state.queue_saver.request_save();
}

/// Schedules a cursor-only queue save (`current_index`, `loop_mode`, `shuffle`, `shuffle_cursor`).
pub fn persist_queue_cursor(state: &AppState) {
    state.queue_saver.request_cursor_save();
}

/// A single delayed write of the playback queue to the database.
#[derive(Clone)]
pub struct QueueSaver {
    tx: std::sync::Arc<tokio::sync::watch::Sender<u64>>,
    items_dirty: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Set by [`Self::close`]: no save is requested or written afterwards.
    closed: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Held while the background task writes, so `close` can wait for it.
    write_gate: std::sync::Arc<tokio::sync::Mutex<()>>,
}

impl QueueSaver {
    /// How long a series of changes (e.g. dragging many items) is merged into one write.
    pub const DEBOUNCE: std::time::Duration = std::time::Duration::from_millis(300);

    pub fn spawn(
        rt: &tokio::runtime::Runtime,
        engine: std::sync::Arc<audio_engine::AudioEngine>,
        db: std::sync::Arc<storage::Database>,
    ) -> Self {
        let (tx, mut rx) = tokio::sync::watch::channel(0u64);
        let items_dirty = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let items_dirty_bg = items_dirty.clone();
        let closed = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let closed_bg = closed.clone();
        let write_gate = std::sync::Arc::new(tokio::sync::Mutex::new(()));
        let write_gate_bg = write_gate.clone();
        rt.spawn(async move {
            while rx.changed().await.is_ok() {
                let extra_wait = if engine.with_queue(|q| q.items.len() >= 1_000) {
                    std::time::Duration::from_millis(600)
                } else {
                    std::time::Duration::ZERO
                };
                tokio::time::sleep(Self::DEBOUNCE + extra_wait).await;
                rx.borrow_and_update();
                let _write = write_gate_bg.lock().await;
                if closed_bg.load(std::sync::atomic::Ordering::Acquire) {
                    return;
                }
                let save_items = items_dirty_bg.swap(false, std::sync::atomic::Ordering::AcqRel);
                if save_items {
                    let queue = engine.queue();
                    if let Err(e) = db.save_queue_state(&queue).await {
                        warn!("Failed to save the queue state: {}", e);
                    }
                    continue;
                }

                let cursor = engine.with_queue(|q| storage::QueueCursorState {
                    current_index: q.current_index,
                    loop_mode: q.loop_mode,
                    shuffle: q.shuffle,
                    shuffle_cursor: q.shuffle_cursor,
                    vacated_slot: q.vacated_slot,
                });
                match db.save_queue_cursor(&cursor).await {
                    Ok(true) => {}
                    Ok(false) => {
                        let queue = engine.queue();
                        if let Err(e) = db.save_queue_state(&queue).await {
                            warn!("Failed to save the queue state: {}", e);
                        }
                    }
                    Err(e) => warn!("Failed to save the queue cursor: {}", e),
                }
            }
        });
        Self {
            tx: std::sync::Arc::new(tx),
            items_dirty,
            closed,
            write_gate,
        }
    }

    /// Stops all further saves and waits for one that is already writing, so nothing is written
    /// after the final synchronous save on quit.
    pub async fn close(&self) {
        self.closed
            .store(true, std::sync::atomic::Ordering::Release);
        drop(self.write_gate.lock().await);
    }

    pub fn request_save(&self) {
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return;
        }
        self.items_dirty
            .store(true, std::sync::atomic::Ordering::Release);
        self.tx.send_modify(|v| *v = v.wrapping_add(1));
    }

    pub fn request_cursor_save(&self) {
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return;
        }
        self.tx.send_modify(|v| *v = v.wrapping_add(1));
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct QueueShuffleOrderDto {
    pub shuffle_order: Vec<usize>,
    pub shuffle_cursor: usize,
    pub items_revision: u64,
}

#[tauri::command]
pub async fn get_queue(state: State<'_, AppState>) -> Result<PlaybackQueue, CommandError> {
    state
        .run_in_order(move |state| state.engine.queue())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_queue_shuffle_order(
    state: State<'_, AppState>,
) -> Result<QueueShuffleOrderDto, CommandError> {
    state
        .run_in_order(move |state| -> Result<QueueShuffleOrderDto, CommandError> {
            let (shuffle_order, shuffle_cursor, items_revision) =
                state.engine.queue_shuffle_order();
            Ok(QueueShuffleOrderDto {
                shuffle_order,
                shuffle_cursor,
                items_revision,
            })
        })
        .await?
}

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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!("Tauri command: add_items_to_queue ({} items)", items.len());
        state.engine.extend_queue(items);
        let ack = state.engine.queue_ack();
        persist_queue_state(&state);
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
    .await
    .map_err(|e| CommandError::internal(format!("Folder walk interrupted: {e}")))?;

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

    let added = items.len();
    state.engine.extend_queue(items);

    // Save the queue state only once, after all items are added
    persist_queue_state(&state);
    Ok(added)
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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!("Tauri command: remove_queue_items({} ids)", ids.len());
        let id_set: HashSet<String> = ids.into_iter().collect();
        let ack = state.engine.remove_items_from_queue(&id_set);
        persist_queue_state(&state);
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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!(
            "Tauri command: move_queue_items({} items -> slot {})",
            from_indices.len(),
            insert_slot
        );
        let ack = state.engine.move_items_in_queue(&from_indices, insert_slot);
        persist_queue_state(&state);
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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!(
            "Tauri command: move_shuffle_items({} positions -> slot {})",
            from_positions.len(),
            insert_slot
        );
        let ack = state
            .engine
            .move_shuffle_items_in_queue(&from_positions, insert_slot);
        persist_queue_state(&state);
        Ok(ack)
    })
    .await?
}

#[tauri::command]
pub async fn cleanup_queue(
    action: QueueCleanupAction,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!("Tauri command: cleanup_queue({:?})", action);
        let ack = state.engine.cleanup_queue(action);
        persist_queue_state(&state);
        Ok(ack)
    })
    .await?
}

#[tauri::command]
pub async fn clear_queue(state: State<'_, AppState>) -> Result<QueueMutationAck, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!("Tauri command: clear_queue()");
        let ack = state.engine.clear_queue();
        persist_queue_state(&state);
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
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        info!("Tauri command: restore_queue_items({} items)", items.len());
        let ack = state.engine.restore_queue_items(items);
        persist_queue_state(&state);
        Ok(ack)
    })
    .await?
}

#[tauri::command]
pub async fn play_queue_index(
    index: usize,
    expected_id: Option<String>,
    start_position_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        info!(
            "Tauri command: play_queue_index({}, expected_id: {:?}, start_position_ms: {:?})",
            index, expected_id, start_position_ms
        );
        let target_index = if let Some(ref target_id) = expected_id {
            state.engine.with_queue(|q| {
                if index < q.items.len() && q.items[index].id == *target_id {
                    index
                } else if let Some(found) = q.items.iter().position(|it| it.id == *target_id) {
                    warn!(
                        "play_queue_index: correcting index from {} to {} for track {}",
                        index, found, target_id
                    );
                    found
                } else {
                    index
                }
            })
        } else {
            index
        };

        let start_pos = start_position_ms
            .filter(|&ms| ms > 0)
            .map(std::time::Duration::from_millis);
        let active = state.engine.play_index_at(target_index, start_pos)?;
        after_track_switch(&state, active.as_ref(), false);
        Ok(active)
    })
    .await?
}

#[tauri::command]
pub async fn play_next(state: State<'_, AppState>) -> Result<Option<QueueItem>, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        info!("Tauri command: play_next()");
        play_next_internal(&state)
    })
    .await?
}

/// Next track + MPRIS sync and queue save (command, system tray).
pub fn play_next_internal(state: &AppState) -> Result<Option<QueueItem>, CommandError> {
    let next_item = state.engine.play_next()?;
    after_track_switch(state, next_item.as_ref(), false);
    Ok(next_item)
}

#[tauri::command]
pub async fn play_previous(state: State<'_, AppState>) -> Result<Option<QueueItem>, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        info!("Tauri command: play_previous()");
        play_previous_internal(&state)
    })
    .await?
}

/// Previous track + MPRIS sync and queue save (command, system tray).
pub fn play_previous_internal(state: &AppState) -> Result<Option<QueueItem>, CommandError> {
    let prev_item = state.engine.play_previous()?;
    after_track_switch(state, prev_item.as_ref(), false);
    Ok(prev_item)
}

/// Shared handling after a track switch: clears the stream tag (except for radio),
/// syncs MPRIS and saves the session and the queue: all of it when `queue_items_changed`,
/// otherwise only the place in it.
pub(crate) fn after_track_switch(
    state: &AppState,
    item: Option<&QueueItem>,
    queue_items_changed: bool,
) {
    if let Some(item) = item {
        if !item.id.starts_with("radio-") {
            crate::commands::playback::clear_radio_state(state);
        }
        crate::commands::playback::sync_mpris_from_queue_item(item, state);
    }
    if queue_items_changed {
        persist_queue_state(state);
    } else {
        persist_queue_cursor(state);
    }
    state.session_saver.request_save();
}

#[tauri::command]
pub async fn set_loop_mode(mode: LoopMode, state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_loop_mode({:?})", mode);
            state.engine.set_loop_mode(mode);
            persist_queue_cursor(state);
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn toggle_shuffle(state: State<'_, AppState>) -> Result<bool, CommandError> {
    state
        .run_in_order(move |state| -> Result<bool, CommandError> {
            let current = state.engine.shuffle();
            let new_val = !current;
            info!("Tauri command: toggle_shuffle({} -> {})", current, new_val);
            state.engine.set_shuffle(new_val);
            persist_queue_cursor(state);
            Ok(new_val)
        })
        .await?
}

/// Sets shuffle to a specific value (idempotent, unlike `toggle_shuffle`).
#[tauri::command]
pub async fn set_shuffle(enabled: bool, state: State<'_, AppState>) -> Result<bool, CommandError> {
    state
        .run_in_order(move |state| -> Result<bool, CommandError> {
            info!("Tauri command: set_shuffle({})", enabled);
            if state.engine.shuffle() != enabled {
                state.engine.set_shuffle(enabled);
                persist_queue_cursor(state);
            }
            Ok(enabled)
        })
        .await?
}

#[tauri::command]
pub fn toggle_stop_after_current(state: State<'_, AppState>) -> Result<bool, CommandError> {
    let current = state.engine.stop_after_current();
    let new_val = !current;
    info!(
        "Tauri command: toggle_stop_after_current({} -> {})",
        current, new_val
    );
    state.engine.set_stop_after_current(new_val);
    Ok(new_val)
}

/// Sets a library track as active (loaded but not playing), e.g. when after the first
/// scan the default demo track is replaced by the user's first track.
/// Does not interrupt current playback.
#[tauri::command]
pub async fn set_active_track(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_active_track({})", track_id);
    if state.engine.state() == domain::PlaybackState::Playing {
        return Ok(());
    }
    let track =
        state.db.get_track_by_id(track_id).await?.ok_or_else(|| {
            CommandError::not_found(format!("Track with ID {track_id} not found"))
        })?;
    let item = state.db.queue_item_for_track(&track).await;
    let state_bg = state.inner().clone();
    let uri = track.path;
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        crate::commands::playback::clear_radio_state(&state_bg);
        state_bg.engine.set_active_item(item);
        state_bg.engine.load_uri(&uri)?;
        Ok(())
    })
    .await??;
    persist_queue_state(&state);
    state.session_saver.request_save();
    Ok(())
}
