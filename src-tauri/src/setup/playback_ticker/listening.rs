//! Records what was listened to: play events in the library, and plays of a self-hosted server.

use super::*;
use crate::setup::server_plays::{ServerPlay, ServerPlayWatch};
use domain::listening::{EndReason, ListeningTracker, PlayUpdate, PlaybackSample};
use std::sync::atomic::AtomicU64;
use storage::{Database, PlayEventUpsert};

/// Emitted when a play first reaches the play threshold:
/// `{ "track_id", "play_count", "last_played_at" }`.
pub const PLAY_RECORDED_EVENT: &str = "auralune://play-recorded";

/// The one tracker. It lives in a static (like the stop flag) so that `shutdown::on_exit` can
/// flush the open event after the ticker has stopped.
static LISTENING: Mutex<ListeningTracker> = Mutex::new(ListeningTracker::new());

/// Held while a play is written.
static PLAY_WRITES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// How many times the plays were reset. A write that was asked for before a reset is dropped.
static PLAY_RESETS: AtomicU64 = AtomicU64::new(0);

/// Forgets the play in progress and those still being written. No play is written until the
/// result is dropped; the song that plays now counts from here on.
pub(crate) async fn drop_open_play() -> tokio::sync::MutexGuard<'static, ()> {
    let writes = PLAY_WRITES.lock().await;
    let mut tracker = LISTENING.lock_safe();
    *tracker = ListeningTracker::new();
    PLAY_RESETS.fetch_add(1, Ordering::Relaxed);
    drop(tracker);
    writes
}

/// Plays of tracks from a self-hosted server, which are reported there instead.
static SERVER_PLAYS: Mutex<ServerPlayWatch> = Mutex::new(ServerPlayWatch::new());

/// Current wall-clock Unix seconds and the local UTC offset in minutes.
fn wall_clock() -> (i64, i32) {
    let now = chrono::Local::now();
    (now.timestamp(), now.offset().local_minus_utc() / 60)
}

/// The engine's duration, or the one in the queue until the engine knows it.
pub(super) fn track_duration_ms(status: &PlaybackStatusDto) -> u64 {
    status
        .duration_ms
        .or_else(|| status.current_track.as_ref().map(|t| t.duration_ms))
        .unwrap_or(0)
}

/// Builds the tracker input from the playback status of one tick.
///
/// A track that loads is not playing yet: the queue is already on it, but the state and the
/// position are still those of the track before it until that one is gone.
pub fn playback_sample(
    status: &PlaybackStatusDto,
    now_ms: u64,
    wall_secs: i64,
    utc_offset_min: i32,
) -> PlaybackSample {
    let track = status.current_track.as_ref();
    PlaybackSample {
        now_ms,
        wall_secs,
        utc_offset_min,
        queue_item_id: track.map(|t| t.id.clone()),
        track_id: track.and_then(|t| t.track_id),
        position_ms: status.position_ms,
        duration_ms: track_duration_ms(status),
        playing: status.state == PlaybackState::Playing && !status.is_loading,
        shuffle: status.shuffle,
        loop_mode: status.loop_mode,
        dsp_engine: status.engine.as_str().to_string(),
        tempo_ratio: status.tempo_ratio,
        pitch_semitones: status.pitch_semitones,
        eq_enabled: status.equalizer_enabled || status.parametric_eq_enabled,
        stems_active: status.is_stems_active,
        outro_ms: 0,
    }
}

/// Feeds one tick to the listening tracker and persists the resulting snapshots in the
/// background. Does nothing (and drops any open event) while the user has history recording off.
pub(super) fn record_listening(
    app: &AppHandle,
    state: &AppState,
    status: &PlaybackStatusDto,
    now_ms: u64,
    outro_ms: u64,
) {
    let (wall_secs, utc_offset_min) = wall_clock();
    if !state.settings.listening_history.load(Ordering::Relaxed) {
        let _ = LISTENING
            .lock_safe()
            .flush_all(EndReason::Interrupted, wall_secs);
        return;
    }
    let sample = PlaybackSample {
        outro_ms,
        ..playback_sample(status, now_ms, wall_secs, utc_offset_min)
    };
    let uri = status.current_track.as_ref().map(|t| t.uri.as_str());
    let play = SERVER_PLAYS.lock_safe().on_sample(&sample, uri);
    if let Some(play) = play {
        send_server_play(state, play);
    }
    let (updates, resets) = {
        let mut tracker = LISTENING.lock_safe();
        let resets = PLAY_RESETS.load(Ordering::Relaxed);
        (tracker.on_sample(&sample), resets)
    };
    for update in updates {
        let (app, db) = (app.clone(), state.db.clone());
        state.rt.spawn(async move {
            let _writes = PLAY_WRITES.lock().await;
            if PLAY_RESETS.load(Ordering::Relaxed) == resets {
                write_play(&app, &db, &update).await;
            }
        });
    }
}

async fn write_play(app: &AppHandle, db: &Database, update: &PlayUpdate) {
    match db.upsert_play_event(&PlayEventUpsert::from(update)).await {
        Ok(outcome) if outcome.newly_counted => {
            let _ = app.emit(
                PLAY_RECORDED_EVENT,
                serde_json::json!({
                    "track_id": outcome.track_id,
                    "play_count": outcome.play_count,
                    "last_played_at": outcome.last_played_at,
                }),
            );
        }
        Ok(_) => {}
        Err(e) => warn!("Failed to save the play event: {e}"),
    }
}

/// Sends one play to the server it came from, in the background. A failure only costs that
/// server its play count, so it is logged and not retried.
fn send_server_play(state: &AppState, play: ServerPlay) {
    let task_state = state.clone();
    state.rt.spawn(async move {
        let provider =
            crate::commands::integrations::search::provider_by_id(&task_state, &play.provider_id);
        let Ok(provider) = provider.await else {
            return;
        };
        let Some(server) = provider.server_sync() else {
            return;
        };
        if let Err(e) = server.report_play(&play.track_id, play.started_at).await {
            warn!("Failed to send a play to {}: {e}", provider.display_name());
        }
    });
}

/// Ends the open play event as `interrupted` and writes it synchronously. Called from
/// `shutdown::on_exit` after [`stop_playback_ticker`], the same way the queue is saved.
pub fn flush_listening_on_exit(state: &AppState) {
    PLAY_RESETS.fetch_add(1, Ordering::Relaxed);
    let (wall_secs, _) = wall_clock();
    let updates = LISTENING
        .lock_safe()
        .flush_all(EndReason::Interrupted, wall_secs);
    if updates.is_empty() {
        return;
    }
    state.rt.block_on(async {
        let _write_guard = PLAY_WRITES.lock().await;
        for update in updates {
            if let Err(e) = state
                .db
                .upsert_play_event(&PlayEventUpsert::from(&update))
                .await
            {
                warn!("Failed to save the play event on quit: {e}");
            }
        }
    });
}
