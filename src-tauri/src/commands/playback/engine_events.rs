//! What the host does with the engine's events. Shared by the playback ticker and the background
//! task that finishes the end of a track.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::queue::after_track_switch;
use crate::setup::playback_ticker::{PLAYBACK_ERROR_EVENT, is_stopping};
use audio_engine::{AudioEngine, EosTicket, PlayerEvent};
use domain::queue::QueueItem;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Emitter;
use tracing::{error, info};

/// Acts on one event. Stream tags and error messages are left to the caller, in `tags` and
/// `errors`.
///
/// Never loads a track itself: that can wait for a slow disk or the network, so it goes to a
/// blocking thread.
pub(super) fn handle_player_event(
    state: &AppState,
    event: PlayerEvent,
    tags: &mut Vec<String>,
    errors: &mut Vec<String>,
) {
    match event {
        PlayerEvent::TrackLooped => {
            info!("The track started over (Repeat)");
            notify_track_looped(state);
        }
        PlayerEvent::EosPending(ticket) => {
            run_in_background(state, move |state| finish_end_of_track(state, ticket));
        }
        PlayerEvent::ReplayPending(uri) => {
            run_in_background(state, move |state| match state.engine.finish_replay(&uri) {
                Ok(true) => notify_track_looped(state),
                Ok(false) => {}
                Err(e) => report_failed_load(state, "Failed to repeat the remote track", e),
            });
        }
        PlayerEvent::AdvancePending(item) => {
            run_in_background(state, move |state| {
                match state.engine.finish_eos_advance(item) {
                    Ok(Some(played)) => after_track_switch(state, Some(&played), false),
                    Ok(None) => {}
                    Err(e) => {
                        report_failed_load(state, "Failed to advance to next remote track", e);
                    }
                }
            });
        }
        PlayerEvent::Tag(tag) => tags.push(tag),
        PlayerEvent::Error(message) => {
            error!("Playback error: {message}");
            if (message.contains("403") || message.contains("Forbidden"))
                && let Some(item) = state.engine.current_item()
                && item.uri.starts_with("auralune-provider://")
            {
                crate::commands::integrations::invalidate_provider_stream(state, &item.uri);
            }
            errors.push(message);
        }
        _ => {}
    }
}

/// Runs `task` on a blocking thread, unless the app is quitting by then.
fn run_in_background(state: &AppState, task: impl FnOnce(&AppState) + Send + 'static) {
    let task_state = state.clone();
    state.rt.spawn_blocking(move || {
        if !is_stopping() {
            task(&task_state);
        }
    });
}

/// Stops, repeats or loads the next track.
fn finish_end_of_track(state: &AppState, ticket: EosTicket) {
    let events = finish_and_announce(&state.engine, ticket, |item| {
        after_track_switch(state, Some(item), false);
    });
    let mut errors = Vec::new();
    for event in events {
        // Tags come from the bus only, never from here.
        handle_player_event(state, event, &mut Vec::new(), &mut errors);
    }
    for message in errors {
        emit_error(state, serde_json::json!({ "message": message }));
    }
}

/// Finishes the end of a track and passes the track the queue has moved to, if any, to `announce`.
///
/// The ticker may have announced that track already, but it counts as stopped while it loads, and
/// nothing else would tell the media controls that it plays now.
fn finish_and_announce(
    engine: &AudioEngine,
    ticket: EosTicket,
    announce: impl FnOnce(&QueueItem),
) -> Vec<PlayerEvent> {
    let left = engine.current_item().map(|item| item.id);
    let events = engine.finish_eos(ticket);
    if let Some(item) = engine.current_item()
        && left.as_deref() != Some(item.id.as_str())
    {
        announce(&item);
    }
    events
}

/// How many times a track has started over (Repeat).
static TRACK_LOOPS: AtomicU64 = AtomicU64::new(0);

/// A number that changes whenever the current track starts over. Whatever keeps notes on a track
/// by its queue row uses it, because the row stays the same then.
pub(crate) fn track_loop_count() -> u64 {
    TRACK_LOOPS.load(Ordering::Relaxed)
}

/// Tells Discord and OS media controls that the current track started over (Repeat).
fn notify_track_looped(state: &AppState) {
    TRACK_LOOPS.fetch_add(1, Ordering::Relaxed);
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.track_looped();
    }
    state.integrations.media_controls.emit_seeked(0);
}

fn report_failed_load(state: &AppState, context: &str, e: audio_engine::AudioEngineError) {
    let CommandError { code, message } = CommandError::from(e).context(context);
    error!("{message}");
    // The code lets the UI offer a fix (e.g. open Settings → External tools).
    emit_error(
        state,
        serde_json::json!({ "message": message, "code": code }),
    );
}

fn emit_error(state: &AppState, payload: serde_json::Value) {
    if let Some(app) = state.providers.events.get() {
        let _ = app.emit(PLAYBACK_ERROR_EVENT, payload);
    }
}

#[cfg(test)]
#[path = "engine_events_test.rs"]
mod tests;
