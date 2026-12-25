//! Play, pause, stop and seek, as used by commands, media keys and the tray.

use super::*;
use std::sync::LazyLock;
use tokio::sync::watch;

#[cfg(test)]
#[path = "transport_test.rs"]
mod tests;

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
            state_bg
                .integrations
                .media_controls
                .update_playback_status(PlaybackState::Playing);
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
struct LoadOrder {
    loads: watch::Sender<Loads>,
    /// Held while a load is announced, so that the newest one is announced last.
    announcing: tokio::sync::Mutex<()>,
}

/// Loads are numbered from 1 in the order they were asked for.
#[derive(Default)]
struct Loads {
    issued: u64,
    running: Vec<u64>,
    /// How often the engine was asked to load something.
    attempts: u64,
    /// The newest one that succeeded.
    loaded: u64,
}

/// One load, running until this is dropped.
struct LoadTicket<'a> {
    loads: &'a watch::Sender<Loads>,
    number: u64,
}

impl Drop for LoadTicket<'_> {
    fn drop(&mut self) {
        self.loads
            .send_modify(|loads| loads.running.retain(|number| *number != self.number));
    }
}

impl LoadTicket<'_> {
    /// Waits until something asked for later is loaded (`true`), or all of it has failed.
    async fn overtaken(&self) -> bool {
        self.loads
            .subscribe()
            .wait_for(|loads| {
                loads.loaded > self.number
                    || loads.running.iter().all(|number| *number <= self.number)
            })
            .await
            .is_ok_and(|loads| loads.loaded > self.number)
    }

    /// Notes that the engine is asked to load now, and returns the number of this attempt.
    fn begin_attempt(&self) -> u64 {
        let mut attempt = 0;
        self.loads.send_modify(|loads| {
            loads.attempts += 1;
            attempt = loads.attempts;
        });
        attempt
    }

    /// Counts this as loaded. Returns `false` when another load began since `attempt`: the engine
    /// may have dropped this one then, which it does without an error.
    fn end_attempt(&self, attempt: u64) -> bool {
        self.loads.send_if_modified(|loads| {
            let certain = loads.attempts == attempt;
            if certain {
                loads.loaded = self.number;
            }
            certain
        })
    }
}

impl LoadOrder {
    fn new() -> Self {
        Self {
            loads: watch::Sender::new(Loads::default()),
            announcing: tokio::sync::Mutex::new(()),
        }
    }

    fn take_ticket(&self) -> LoadTicket<'_> {
        let mut number = 0;
        self.loads.send_modify(|loads| {
            loads.issued += 1;
            number = loads.issued;
            loads.running.push(number);
        });
        LoadTicket {
            loads: &self.loads,
            number,
        }
    }

    /// Runs `check`, then `load` and `announce` with what it found. Returns `false`, and no error,
    /// when something asked for later is loaded instead: then it does not load, or at least does
    /// not announce.
    ///
    /// While something asked for later is still on its way, this waits for it: the caller plays
    /// next, and would start the wrong song otherwise. If all of that fails, this one is loaded
    /// after all, a second time if the engine may have dropped it.
    async fn run<S, E, L, A>(
        &self,
        check: impl Future<Output = Result<S, E>>,
        load: impl Fn(S) -> L,
        announce: impl FnOnce(S) -> A,
    ) -> Result<bool, E>
    where
        S: Clone,
        L: Future<Output = Result<(), E>>,
        A: Future<Output = Result<(), E>>,
    {
        let ticket = self.take_ticket();
        let checked = check.await;
        if ticket.overtaken().await {
            return Ok(false);
        }
        let found = checked?;

        loop {
            let attempt = ticket.begin_attempt();
            let result = load(found.clone()).await;
            if ticket.overtaken().await {
                return Ok(false);
            }
            result?;
            if ticket.end_attempt(attempt) {
                break;
            }
            if ticket.overtaken().await {
                return Ok(false);
            }
        }

        let _turn = self.announcing.lock().await;
        if self.loads.borrow().loaded > ticket.number {
            return Ok(false);
        }
        announce(found).await?;
        Ok(true)
    }
}

/// Loads a file, a stream address or a provider track without playing it, and announces it.
/// When another one was opened since and is loaded, that one stays and is not announced over.
pub async fn load_internal(state: &AppState, path: &str) -> Result<(), CommandError> {
    static ORDER: LazyLock<LoadOrder> = LazyLock::new(LoadOrder::new);
    // The queue row is looked up before the load, so that nothing slow separates the two.
    let check = async {
        let source = playable_or_library_source(&state.db, path).await?;
        if path.starts_with("auralune-provider://") {
            return Ok::<_, CommandError>((source, None));
        }
        // The address as given: the library and the queue may know the file by another spelling.
        Ok((source, Some(resolve_queue_item(path, state).await)))
    };
    let load = |(source, _): (String, Option<QueueItem>)| async move {
        let state_bg = state.clone();
        tokio::task::spawn_blocking(move || state_bg.engine.load_uri(&source)).await??;
        Ok::<_, CommandError>(())
    };
    let announce = |(_, item): (String, Option<QueueItem>)| async move {
        clear_radio_state(state);
        let state_bg = state.clone();
        let uri = path.to_string();
        tokio::task::spawn_blocking(move || {
            let queue_item = item.unwrap_or_else(|| provider_queue_item(&state_bg, &uri));
            state_bg.engine.set_active_item(queue_item.clone());
            after_track_switch(&state_bg, Some(&queue_item), true);
        })
        .await?;
        Ok::<_, CommandError>(())
    };

    if !ORDER.run(check, load, announce).await? {
        info!("Not playing a file, because another one was opened after it");
    }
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
