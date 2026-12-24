//! Playback commands for the frontend.

use super::*;
use crate::setup::window_activity::WindowActivity;
use tauri::ipc::{Channel, InvokeResponseBody};

#[tauri::command]
pub async fn load_file(path: String, state: State<'_, AppState>) -> Result<(), CommandError> {
    info!("Tauri command: load_file('{path}')");
    let state_bg = state.inner().clone();
    let path_bg = path.clone();
    tokio::task::spawn_blocking(move || state_bg.engine.load_uri(&path_bg)).await??;

    clear_radio_state(&state);

    let queue_item = if path.starts_with("auralune-provider://") {
        state
            .engine
            .current_item()
            .filter(|it| it.uri == path)
            .or_else(|| {
                state
                    .engine
                    .with_queue(|q| q.items.iter().find(|it| it.uri == path).cloned())
            })
            .unwrap_or_else(|| QueueItem {
                id: crate::commands::queue::new_queue_item_id("provider"),
                track_id: None,
                uri: path.clone(),
                title: path.clone(),
                artist: "Streaming".to_string(),
                album: None,
                duration_ms: 0,
            })
    } else {
        resolve_queue_item(&path, &state).await
    };

    state.engine.set_active_item(queue_item.clone());
    after_track_switch(&state, Some(&queue_item), true);
    Ok(())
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

#[tauri::command]
pub fn set_volume(
    volume: f64,
    smooth: Option<bool>,
    fade_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let is_smooth = smooth.unwrap_or(false);
    if is_smooth {
        let duration = Duration::from_millis(fade_ms.unwrap_or(90));
        state.engine.set_volume_smooth(volume, duration)?;
    } else {
        state.engine.set_volume(volume)?;
    }
    state.integrations.mpris_volume.schedule_update(
        &state.integrations.media_controls,
        &state.rt,
        volume,
    );
    state.session_saver.request_periodic_save();
    Ok(())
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
