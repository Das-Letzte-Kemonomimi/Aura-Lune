//! Playback commands for the frontend.

use super::*;
use crate::setup::window_activity::WindowActivity;
use tauri::ipc::{Channel, InvokeResponseBody};

/// Returns `false` when another file was opened since. The caller must not go on then: `play` and
/// `seek` would reach the later file.
#[tauri::command]
pub async fn load_file(path: String, state: State<'_, AppState>) -> Result<bool, CommandError> {
    info!(
        "Tauri command: load_file('{}')",
        domain::redact::redact_urls(&path)
    );
    load_internal(&state, &path).await
}

#[tauri::command]
pub async fn play(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { play_internal(&state) })
        .await?
}

#[tauri::command]
pub async fn pause(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { pause_internal(&state) })
        .await?
}

/// Plays or pauses, as the play/pause key of a keyboard does. Returns the state it asked for.
#[tauri::command]
pub async fn play_pause(state: State<'_, AppState>) -> Result<PlaybackState, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || play_pause_internal(&state)).await?
}

#[tauri::command]
pub async fn stop(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { stop_internal(&state) })
        .await?
}

#[tauri::command]
pub async fn seek(
    position_ms: u64,
    fade: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        seek_internal(&state, position_ms, fade)
    })
    .await?
}

/// Tells the engine that an A-B loop is set on the current track, so it does not move on to the
/// next one before the loop jumps back.
#[tauri::command]
pub async fn set_section_loop(
    active: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || state.engine.set_section_loop(active)).await?;
    Ok(())
}

/// Sets the volume, over a short ramp when `smooth`. Not `async`, so that the many changes of a fast
/// drag keep their order. It cannot hold up the main thread: it takes no pipeline lock, only
/// atomics, the fader's short mutex and one element property.
#[tauri::command]
pub fn set_volume(
    volume: f64,
    smooth: Option<bool>,
    fade_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let ramp = smooth
        .unwrap_or(false)
        .then(|| Duration::from_millis(fade_ms.unwrap_or(90)));
    set_volume_internal(&state, volume, ramp)
}

/// Sends the levels and spectrum of what is being heard to `frames`, up to 60 times a second while audio
/// plays and the window is open. The layout is `VisualFrame::to_bytes`. A new call replaces the
/// previous receiver. Not `async`, so that a start and a stop keep their order.
#[tauri::command]
pub fn start_visualizer(
    frames: Channel<InvokeResponseBody>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let app_state = state.inner().clone();
    state
        .engine
        .set_visual_frame_sink(Some(Arc::new(move |frame| {
            if app_state.window_activity.current() != WindowActivity::Hidden {
                let _ = frames.send(InvokeResponseBody::Raw(frame.to_bytes()));
            }
        })));
    Ok(())
}

/// Stops the frames of [`start_visualizer`] and the analyser behind them.
#[tauri::command]
pub fn stop_visualizer(state: State<'_, AppState>) -> Result<(), CommandError> {
    state.engine.set_visual_frame_sink(None);
    Ok(())
}

/// Returns the last status computed by the playback ticker (a cheap snapshot copy).
/// Before the first ticker tick, a snapshot is returned without draining the bus.
#[tauri::command]
pub async fn get_status(state: State<'_, AppState>) -> Result<PlaybackStatusDto, CommandError> {
    let cached = state.last_status.read_safe().clone();
    if let Some(cached) = cached {
        return Ok((*cached).clone());
    }
    let state = state.inner().clone();
    Ok(tokio::task::spawn_blocking(move || snapshot_status(&state)).await?)
}
