//! Commands that change what plays next.

use super::*;

/// The row to play when the UI asks for `index`: the queue may have changed since it was shown, so
/// the row with `expected_id` counts, wherever it is now. `None` when that row is gone.
pub fn queue_row_to_play(
    items: &[QueueItem],
    index: usize,
    expected_id: Option<&str>,
) -> Option<usize> {
    let Some(expected_id) = expected_id else {
        return Some(index);
    };
    // The index first: queues saved by older versions can hold the same id twice.
    if items.get(index).is_some_and(|item| item.id == expected_id) {
        return Some(index);
    }
    let found = items.iter().position(|item| item.id == expected_id)?;
    warn!("play_queue_index: correcting index from {index} to {found} for track {expected_id}");
    Some(found)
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
        let target_index = state
            .engine
            .with_queue(|q| queue_row_to_play(&q.items, index, expected_id.as_deref()))
            .ok_or_else(|| CommandError::not_found("This track is no longer in the queue"))?;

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
/// otherwise only the place in it. Blocking: asks the engine for its state.
pub(crate) fn after_track_switch(
    state: &AppState,
    item: Option<&QueueItem>,
    queue_items_changed: bool,
) {
    if let Some(item) = item {
        if !item.is_radio_station() {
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

/// Switches "stop after this track" on or off, for callers that know which one they want (the
/// sleep timer). Returns the value now in force.
#[tauri::command]
pub fn set_stop_after_current(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, CommandError> {
    info!("Tauri command: set_stop_after_current({enabled})");
    state.engine.set_stop_after_current(enabled);
    Ok(enabled)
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
    let engine = state.engine.clone();
    let playback = tokio::task::spawn_blocking(move || engine.state()).await?;
    if playback == domain::PlaybackState::Playing {
        return Ok(());
    }
    let track =
        state.db.get_track_by_id(track_id).await?.ok_or_else(|| {
            CommandError::not_found(format!("Track with ID {track_id} not found"))
        })?;
    let item = state.db.queue_item_for_track(&track).await;
    let state_bg = state.inner().clone();
    let uri = track.path;
    let applied = tokio::task::spawn_blocking(move || -> Result<bool, CommandError> {
        if state_bg.engine.state() == domain::PlaybackState::Playing {
            return Ok(false);
        }
        crate::commands::playback::clear_radio_state(&state_bg);
        state_bg.engine.set_active_item(item);
        state_bg.engine.load_uri(&uri)?;
        Ok(true)
    })
    .await??;
    if applied {
        persist_queue_state(&state);
        state.session_saver.request_save();
    }
    Ok(())
}
