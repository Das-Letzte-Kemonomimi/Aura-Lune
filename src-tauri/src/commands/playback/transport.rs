//! Play, pause, stop and seek, as used by commands, media keys and the tray.

use super::*;
use std::sync::LazyLock;

#[cfg(test)]
#[path = "transport_test.rs"]
mod tests;

/// Gives `added` songs, indexed because they were opened, their artists and albums. A scan alone
/// records neither, and later scans see the files as unchanged. It runs on its own, because a
/// library job can hold it up for minutes and playback must not wait.
fn regroup_opened_files(state: &AppState, app_handle: &tauri::AppHandle, added: usize) {
    let state = state.clone();
    let app = app_handle.clone();
    tokio::spawn(async move {
        crate::commands::library_refresh::regroup_library_in_turn(&state).await;
        let _ = app.emit(
            crate::commands::library::LIBRARY_TAGS_REFRESHED_EVENT,
            added,
        );
    });
}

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
    if !local_paths.is_empty() {
        match state.scanner.scan_paths(&local_paths, &state.db).await {
            Ok(summary) if summary.new_or_updated_tracks > 0 => {
                regroup_opened_files(state, app_handle, summary.new_or_updated_tracks);
            }
            Ok(_) => {}
            Err(err) => tracing::warn!("Failed to index external files into library: {err}"),
        }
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
            None => resolve_queue_item(file, &state.db).await,
        });
    }

    clear_radio_state(state);

    let append = playback_mode == "append";
    let state_bg = state.clone();
    let started = tokio::task::spawn_blocking(move || {
        let played = if append {
            state_bg.engine.append_and_play(new_items, 0, None)
        } else {
            state_bg.engine.set_queue(new_items, Some(0))
        };
        let played = played.unwrap_or_else(|e| {
            tracing::warn!("enqueue_and_play_files failed (append: {append}): {e}");
            None
        });
        if played.is_none() {
            let current = state_bg.engine.state();
            state_bg
                .integrations
                .media_controls
                .update_playback_status(current);
        }
        after_track_switch(&state_bg, played.as_ref(), true);
    })
    .await;
    if let Err(e) = started {
        tracing::warn!("enqueue_and_play_files failed: {e}");
    }
    let _ = app_handle.emit("queue_changed", ());
}

/// Lets the file opened last win. Files are checked before they are loaded, and on a sleeping disk
/// that takes longer than opening another file.
#[derive(Default)]
pub(super) struct LoadOrder {
    /// Number of the newest load.
    newest: AtomicU64,
    /// Held while a load is announced, so that an older one cannot be announced after a newer one.
    announcing: Mutex<()>,
}

pub(super) static LOAD_ORDER: LazyLock<LoadOrder> = LazyLock::new(LoadOrder::default);

impl LoadOrder {
    /// Runs the steps of one load. Once a newer load has begun, this one stops before its next step
    /// and returns `false`, also when a step failed.
    ///
    /// The newer one decides alone: when it fails, this one is not taken up again.
    pub(super) async fn run<S: Send + 'static, I: Send + 'static>(
        &'static self,
        check: impl Future<Output = Result<S, CommandError>>,
        load: impl FnOnce(S, Box<dyn Fn() -> bool + Send + Sync>) -> Result<bool, CommandError>
        + Send
        + 'static,
        describe: impl Future<Output = I>,
        announce: impl FnOnce(I) + Send + 'static,
    ) -> Result<bool, CommandError> {
        let number = self.newest.fetch_add(1, Ordering::SeqCst) + 1;
        let overtaken = move || self.newest.load(Ordering::SeqCst) != number;

        let checked = check.await;
        if overtaken() {
            return Ok(false);
        }
        let source = checked?;
        // Checked again on its own thread and inside the engine under `source_lock`.
        let still_latest: Box<dyn Fn() -> bool + Send + Sync> = Box::new(move || !overtaken());
        let loading = move || {
            if overtaken() {
                Ok(false)
            } else {
                load(source, still_latest)
            }
        };
        let loaded = tokio::task::spawn_blocking(loading).await;
        if overtaken() {
            return Ok(false);
        }
        if !loaded?? {
            return Ok(false);
        }

        let item = describe.await;
        let announced = tokio::task::spawn_blocking(move || {
            let _turn = self.announcing.lock_safe();
            if overtaken() {
                return false;
            }
            announce(item);
            true
        });
        Ok(announced.await?)
    }
}

/// Loads a file, a stream address or a provider track without playing it, and announces it.
/// Returns `false` when another one was opened since: the caller must not play then.
pub async fn load_internal(state: &AppState, path: &str) -> Result<bool, CommandError> {
    let describe = async {
        if path.starts_with("auralune-provider://") {
            return None;
        }
        // The address as given: the library and the queue may know the file by another spelling.
        Some(resolve_queue_item(path, &state.db).await)
    };
    let (engine, state_bg, uri) = (state.engine.clone(), state.clone(), path.to_string());
    let announce = move |item: Option<QueueItem>| {
        clear_radio_state(&state_bg);
        let queue_item = item.unwrap_or_else(|| provider_queue_item(&state_bg, &uri));
        state_bg.engine.set_active_item(queue_item.clone());
        after_track_switch(&state_bg, Some(&queue_item), true);
    };

    let loaded = LOAD_ORDER
        .run(
            playable_or_library_source(&state.db, path),
            move |source: String, still_latest| Ok(engine.load_uri_if(&source, still_latest)?),
            describe,
            announce,
        )
        .await?;
    if !loaded {
        info!("Not playing a file, because another one was opened after it");
    }
    Ok(loaded)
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
    if state.engine.state() != PlaybackState::Playing {
        // Pause or Stop was pressed while the track loaded, or another one was opened. Whoever did
        // that tells the desktop.
        state.session_saver.request_save();
        return Ok(());
    }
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

/// Plays or pauses, whichever a single play/pause key means now, and returns what it asked for.
/// A track that is loading and starts by itself counts as playing, so the key pauses it.
pub fn play_pause_internal(state: &AppState) -> Result<PlaybackState, CommandError> {
    if state.engine.is_playing_or_starting() {
        pause_internal(state)?;
        Ok(PlaybackState::Paused)
    } else {
        play_internal(state)?;
        Ok(PlaybackState::Playing)
    }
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
