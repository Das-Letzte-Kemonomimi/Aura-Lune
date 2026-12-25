//! Play, pause, stop and seek, as used by commands, media keys and the tray.

use super::*;

pub async fn enqueue_and_play_files(
    files: Vec<String>,
    state: &AppState,
    app_handle: &tauri::AppHandle,
) {
    if files.is_empty() {
        return;
    }

    info!("Processing and playing external files: {files:?}");

    // Ensure opened/dropped local audio files are indexed in the library (with genre tags)
    // so playback history and Recap & Stats track them automatically.
    let local_paths: Vec<PathBuf> = files
        .iter()
        .filter(|f| !f.starts_with("http://") && !f.starts_with("https://"))
        .map(PathBuf::from)
        .collect();
    if !local_paths.is_empty()
        && let Err(err) = state.scanner.scan_paths(&local_paths, &state.db).await
    {
        tracing::warn!("Failed to index external files into library: {err}");
    }

    let playback_mode = state
        .db
        .get_app_setting("album_playback_mode")
        .await
        .unwrap_or(None)
        .unwrap_or_else(|| "replace".to_string());

    let known = state.db.get_tracks_with_album_by_paths(&files).await;
    let known = known.unwrap_or_default();
    let mut new_items = Vec::with_capacity(files.len());
    for file in &files {
        new_items.push(match known.get(file) {
            Some((track, album)) => {
                crate::commands::queue::library_queue_item(track, album.clone())
            }
            None => resolve_queue_item(file, state).await,
        });
    }

    clear_radio_state(state);

    let played = if playback_mode == "append" {
        let state_bg = state.clone();
        tokio::task::spawn_blocking(move || {
            match state_bg.engine.append_and_play(new_items, 0, None) {
                Ok(item) => item,
                Err(e) => {
                    tracing::warn!("enqueue_and_play_files append_and_play failed: {e}");
                    None
                }
            }
        })
        .await
        .map_err(|e| tracing::warn!("enqueue_and_play_files failed: {e}"))
        .ok()
        .flatten()
    } else {
        let state_bg = state.clone();
        tokio::task::spawn_blocking(
            move || match state_bg.engine.set_queue(new_items, Some(0)) {
                Ok(item) => item,
                Err(e) => {
                    tracing::warn!("enqueue_and_play_files set_queue failed: {e}");
                    None
                }
            },
        )
        .await
        .map_err(|e| tracing::warn!("enqueue_and_play_files failed: {e}"))
        .ok()
        .flatten()
    };

    if played.is_none() {
        state
            .integrations
            .media_controls
            .update_playback_status(PlaybackState::Playing);
    }
    after_track_switch(state, played.as_ref(), true);
    let _ = app_handle.emit("queue_changed", ());
}

/// Loads a file, a stream address or a provider track without playing it, and announces it.
pub async fn load_internal(state: &AppState, path: &str) -> Result<(), CommandError> {
    let source = playable_or_library_source(&state.db, path).await?;
    let state_bg = state.clone();
    tokio::task::spawn_blocking(move || state_bg.engine.load_uri(&source)).await??;

    clear_radio_state(state);

    let queue_item = if path.starts_with("auralune-provider://") {
        provider_queue_item(state, path)
    } else {
        // The address as given: the library and the queue may know the file by another spelling.
        resolve_queue_item(path, state).await
    };

    state.engine.set_active_item(queue_item.clone());
    after_track_switch(state, Some(&queue_item), true);
    Ok(())
}

/// The queue row that already holds a provider track, or a new one named after its address.
fn provider_queue_item(state: &AppState, uri: &str) -> QueueItem {
    state
        .engine
        .current_item()
        .filter(|it| it.uri == uri)
        .or_else(|| {
            state
                .engine
                .with_queue(|q| q.items.iter().find(|it| it.uri == uri).cloned())
        })
        .unwrap_or_else(|| QueueItem {
            id: crate::commands::queue::new_queue_item_id("provider"),
            track_id: None,
            uri: uri.to_string(),
            title: uri.to_string(),
            artist: "Streaming".to_string(),
            album: None,
            duration_ms: 0,
        })
}

/// Plays audio via the audio engine and updates desktop status.
pub fn play_internal(state: &AppState) -> Result<(), CommandError> {
    let was_stopped = state.engine.state() == PlaybackState::Stopped;
    state.engine.play_with_fade(true)?;
    if was_stopped {
        // Read apart from the `if let`, which would hold the lock through its body.
        let radio = state.radio.lock_safe().active.clone();
        if let Some(ctx) = radio {
            sync_initial_station_and_spawn_api(state, ctx);
            state.session_saver.request_save();
            return Ok(());
        }
    }
    sync_desktop_playback_state(state, PlaybackState::Playing);
    state.session_saver.request_save();
    Ok(())
}

/// Pauses audio with a gentle fade-out and updates desktop status.
pub fn pause_internal(state: &AppState) -> Result<(), CommandError> {
    state.engine.pause_with_fade(true)?;
    sync_desktop_playback_state(state, PlaybackState::Paused);
    state.session_saver.request_save();
    Ok(())
}

/// Stops playback, clears live radio context, updates desktop status, and persists session state.
pub fn stop_internal(state: &AppState) -> Result<(), CommandError> {
    clear_radio_state(state);
    state.engine.stop()?;
    sync_desktop_playback_state(state, PlaybackState::Stopped);
    state.session_saver.request_save();
    Ok(())
}

/// Sets the volume, at once or over `ramp`, and tells the desktop and the saved session.
pub fn set_volume_internal(
    state: &AppState,
    volume: f64,
    ramp: Option<Duration>,
) -> Result<(), CommandError> {
    match ramp {
        Some(duration) => state.engine.set_volume_smooth(volume, duration)?,
        None => state.engine.set_volume(volume)?,
    }
    state.integrations.mpris_volume.schedule_update(
        &state.integrations.media_controls,
        &state.rt,
        volume,
    );
    state.session_saver.request_periodic_save();
    Ok(())
}

/// Seeks to a position in milliseconds with optional crossfade.
pub fn seek_internal(
    state: &AppState,
    position_ms: u64,
    fade: Option<bool>,
) -> Result<(), CommandError> {
    let should_fade = fade.unwrap_or(true);
    state
        .engine
        .seek_with_fade(Duration::from_millis(position_ms), should_fade)?;
    announce_seek(state, position_ms);
    Ok(())
}

/// Jumps to just before the end of the track (trailing silence), keeping the next one gapless.
pub fn skip_to_track_end_internal(state: &AppState, position_ms: u64) -> Result<(), CommandError> {
    let sought = state
        .engine
        .skip_to_track_end(Duration::from_millis(position_ms))?;
    // After a change of track the position belongs to the old one.
    if sought {
        announce_seek(state, position_ms);
    }
    Ok(())
}

/// Tells the desktop integrations and the saved session about a new position.
fn announce_seek(state: &AppState, position_ms: u64) {
    state.integrations.media_controls.emit_seeked(position_ms);

    if let Some(discord) = &state.integrations.discord_rpc {
        discord.update_position(position_ms);
    }

    state.session_saver.request_save();
}
