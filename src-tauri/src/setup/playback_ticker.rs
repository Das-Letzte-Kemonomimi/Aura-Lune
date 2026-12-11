//! Backend playback status loop.
//!
//! Previously the GStreamer bus (end of track, move to the next one, loop) was drained
//! only when the frontend called `get_status`. A WebView hidden in the tray or throttled
//! therefore stopped the move from track to track.
//!
//! The ticker runs on its own thread, independent of the UI, and on every tick:
//! 1. builds the status through [`tick_status`] (drains the bus, updates Waybar),
//! 2. remembers it as the snapshot returned by the `get_status` command,
//! 3. emits the [`PLAYBACK_STATUS_EVENT`] event to the frontend,
//! 4. syncs MPRIS after an automatic track change,
//! 5. records play events (listening time, skips, play counts) through the pure
//!    [`ListeningTracker`] and persists them idempotently,
//! 6. applies silence trimming at the start and end of a track (when enabled),
//! 7. fills the queue with similar tracks before it runs out (Autoplay).

use crate::commands::playback::{sync_mpris_from_queue_item, tick_status, PlaybackStatusDto};
use crate::setup::autoplay::AutoplayFiller;
use crate::setup::server_plays::{ServerPlay, ServerPlayWatch};
use crate::setup::silence_trim::SilenceTrimmer;
use crate::AppState;
use domain::listening::{outro_ms, EndReason, ListeningTracker, PlaybackSample};
use domain::PlaybackState;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use storage::PlayEventUpsert;
use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};

/// Name of the event carrying the playback status (`PlaybackStatusDto`).
pub const PLAYBACK_STATUS_EVENT: &str = "auralune://playback-status";
/// Event with a playback (GStreamer) error message for the UI: `{ "message": "…" }`.
pub const PLAYBACK_ERROR_EVENT: &str = "auralune://playback-error";
/// Emitted when a play first reaches the play threshold:
/// `{ "track_id", "play_count", "last_played_at" }`.
pub const PLAY_RECORDED_EVENT: &str = "auralune://play-recorded";

/// Tick interval while playing (smooth progress bar and visualisations). Matches
/// `audio_engine::spectrum::SPECTRUM_INTERVAL`, so each tick shows one fresh spectrum frame.
pub const TICK_PLAYING: Duration = Duration::from_millis(50);
/// Tick interval while paused / stopped.
pub const TICK_IDLE: Duration = Duration::from_millis(250);
/// Keepalive / tray-hidden emit interval.
pub const EMIT_KEEPALIVE: Duration = Duration::from_secs(1);

/// Decides whether the ticker should emit [`PLAYBACK_STATUS_EVENT`] on this tick.
///
/// Always emits the first status (`prev` is `None`). While the window is hidden in the tray,
/// emits are capped at once per second (`>= EMIT_KEEPALIVE`). Otherwise emits whenever the DTO
/// changed or at least `EMIT_KEEPALIVE` has passed since the last emit.
pub fn should_emit(
    prev: Option<&PlaybackStatusDto>,
    next: &PlaybackStatusDto,
    since_last: Duration,
    hidden: bool,
) -> bool {
    let Some(prev) = prev else {
        return true;
    };
    if hidden {
        return since_last >= EMIT_KEEPALIVE;
    }
    prev != next || since_last >= EMIT_KEEPALIVE
}

/// Ticker stop flag and the lock of the running tick: [`stop_playback_ticker`] waits until
/// the current tick ends, so after it returns the ticker no longer writes the Waybar status.
static STOP_REQUESTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static TICK_IN_PROGRESS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Stops the ticker (when the app quits) and waits for the running tick to finish.
pub fn stop_playback_ticker() {
    STOP_REQUESTED.store(true, Ordering::SeqCst);
    drop(TICK_IN_PROGRESS.lock());
}

/// Starts the ticker on a dedicated thread. Called once, after `app.manage(AppState)`.
pub fn spawn_playback_ticker(app: AppHandle) {
    let spawn = std::thread::Builder::new()
        .name("auralune-playback-ticker".into())
        .spawn(move || run(app));
    if let Err(e) = spawn {
        warn!("Failed to start the playback status thread: {}", e);
    }
}

fn run(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>().map(|s| s.inner().clone()) else {
        warn!("Playback ticker: no AppState, the loop did not start");
        return;
    };
    info!("Playback ticker started");

    let started = Instant::now();
    let mut track_watch = TrackChangeWatcher::default();
    let mut trimmer = SilenceTrimmer::default();
    let mut autoplay = AutoplayFiller::default();
    let mut last_prewarmed_uris: Vec<String> = Vec::new();
    let mut last_emitted: Option<Arc<PlaybackStatusDto>> = None;
    let mut last_emitted_at = Instant::now();
    let mut last_playback_state: Option<PlaybackState> = None;

    let mut errors = Vec::new();
    loop {
        let tick_guard = TICK_IN_PROGRESS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if STOP_REQUESTED.load(Ordering::SeqCst) {
            info!("Playback ticker stopped");
            return;
        }
        let status = Arc::new(tick_status(&state, &mut errors));
        for message in errors.drain(..) {
            let _ = app.emit(
                PLAYBACK_ERROR_EVENT,
                serde_json::json!({ "message": message }),
            );
        }
        let now_ms = started.elapsed().as_millis() as u64;

        if let Ok(mut cached) = state.last_status.write() {
            *cached = Some(Arc::clone(&status));
        }

        let hidden = state.window_hidden.load(Ordering::Relaxed);
        if should_emit(
            last_emitted.as_deref(),
            &status,
            last_emitted_at.elapsed(),
            hidden,
        ) {
            let _ = app.emit(PLAYBACK_STATUS_EVENT, status.as_ref());
            last_emitted = Some(Arc::clone(&status));
            last_emitted_at = Instant::now();
        }

        if track_watch.changed(&status) {
            if let Some(item) = &status.current_track {
                sync_mpris_from_queue_item(item, &state);
            }
            crate::commands::queue::persist_queue_cursor(&state);
            state.session_saver.request_save();
        } else if last_playback_state.is_some_and(|prev| prev != status.state) {
            state.session_saver.request_save();
        } else if status.state == PlaybackState::Playing {
            state.session_saver.request_periodic_save();
        }
        last_playback_state = Some(status.state);

        record_listening(&app, &state, &status, now_ms, trimmer.audible_end_ms());

        crate::commands::integrations::note_playing_uri(
            status.current_track.as_ref().map(|t| t.uri.as_str()),
        );
        trimmer.on_tick(&state, &status);
        autoplay.on_tick(&state, &status, trimmer.audible_end_ms());
        maybe_prewarm_next_provider_track(&state, &status, &mut last_prewarmed_uris);
        drop(tick_guard);

        std::thread::sleep(next_interval(&status));
    }
}

fn next_interval(status: &PlaybackStatusDto) -> Duration {
    if status.state == PlaybackState::Playing {
        TICK_PLAYING
    } else {
        TICK_IDLE
    }
}

const PREWARM_MIN_PLAY_MS: u64 = 2_000;
const PREWARM_LOOKAHEAD: usize = 2;

/// Whether to pre-warm the upcoming remote tracks now: steady playback, and a provider cache that
/// can hold them. With the cache off every resolve prunes all files but its own, so a pre-warm
/// would delete the file that is playing.
pub fn prewarm_wanted(status: &PlaybackStatusDto, provider_cache_enabled: bool) -> bool {
    provider_cache_enabled
        && status.state == PlaybackState::Playing
        && !status.is_loading
        && status.position_ms >= PREWARM_MIN_PLAY_MS
}

/// Pre-warms up to two upcoming queued `auralune-provider://` items shortly after playback starts
/// so manual skips and automatic track transitions stay smooth without cold stalls.
fn maybe_prewarm_next_provider_track(
    state: &AppState,
    status: &PlaybackStatusDto,
    last_prewarmed_uris: &mut Vec<String>,
) {
    if STOP_REQUESTED.load(Ordering::Relaxed)
        || !prewarm_wanted(status, state.provider_cache_enabled.load(Ordering::Relaxed))
    {
        return;
    }
    let upcoming_uris: Vec<String> = state.engine.with_queue(|q| {
        if q.loop_mode == domain::queue::LoopMode::Track {
            return Vec::new();
        }
        q.peek_upcoming(PREWARM_LOOKAHEAD)
            .into_iter()
            .map(|it| it.uri.clone())
            .filter(|uri| uri.starts_with("auralune-provider://"))
            .collect()
    });
    if upcoming_uris.is_empty() {
        last_prewarmed_uris.clear();
        return;
    }
    let to_prewarm: Vec<String> = upcoming_uris
        .iter()
        .filter(|uri| !last_prewarmed_uris.contains(uri))
        .cloned()
        .collect();
    if to_prewarm.is_empty() {
        return;
    }
    *last_prewarmed_uris = upcoming_uris;
    let st = state.clone();
    state.rt.spawn(async move {
        for uri in to_prewarm {
            crate::commands::integrations::prewarm_provider_uri(&st, &uri).await;
        }
    });
}

/// Detects a change of the current queue item (by `id`), including the automatic move after EOS.
#[derive(Debug, Default)]
pub struct TrackChangeWatcher {
    last_id: Option<String>,
}

impl TrackChangeWatcher {
    /// Returns `true` on the first tick with a different track than before.
    pub fn changed(&mut self, status: &PlaybackStatusDto) -> bool {
        let id = status.current_track.as_ref().map(|t| t.id.clone());
        if id == self.last_id {
            return false;
        }
        let is_first_observation = self.last_id.is_none();
        self.last_id = id;
        // The first read after start-up is the state restored from the session, so MPRIS is not overwritten.
        !is_first_observation
    }
}

/// The one tracker. It lives in a static (like the stop flag) so that `shutdown::on_exit` can
/// flush the open event after the ticker has stopped.
static LISTENING: std::sync::Mutex<ListeningTracker> =
    std::sync::Mutex::new(ListeningTracker::new());

/// Plays of tracks from a self-hosted server, which are reported there instead.
static SERVER_PLAYS: std::sync::Mutex<ServerPlayWatch> =
    std::sync::Mutex::new(ServerPlayWatch::new());

/// Current wall-clock Unix seconds and the local UTC offset in minutes.
fn wall_clock() -> (i64, i32) {
    let now = chrono::Local::now();
    (now.timestamp(), now.offset().local_minus_utc() / 60)
}

/// Builds the tracker input from the playback status of one tick.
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
        duration_ms: status
            .duration_ms
            .or_else(|| track.map(|t| t.duration_ms))
            .unwrap_or(0),
        playing: status.state == PlaybackState::Playing,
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
fn record_listening(
    app: &AppHandle,
    state: &AppState,
    status: &PlaybackStatusDto,
    now_ms: u64,
    audible_end_ms: Option<u64>,
) {
    let (wall_secs, utc_offset_min) = wall_clock();
    let mut sample = playback_sample(status, now_ms, wall_secs, utc_offset_min);
    sample.outro_ms = outro_ms(
        sample.duration_ms,
        state.engine.crossfade_duration_ms(),
        audible_end_ms,
    );
    if state.listening_history_enabled.load(Ordering::Relaxed) {
        let uri = status.current_track.as_ref().map(|t| t.uri.as_str());
        let play = SERVER_PLAYS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .on_sample(sample.clone(), uri);
        if let Some(play) = play {
            send_server_play(state, play);
        }
    }
    let updates = {
        let mut tracker = LISTENING
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !state.listening_history_enabled.load(Ordering::Relaxed) {
            let _ = tracker.flush_all(EndReason::Interrupted, wall_secs);
            return;
        }
        tracker.on_sample(&sample)
    };
    for update in updates {
        let db = state.db.clone();
        let app = app.clone();
        state.rt.spawn(async move {
            match db.upsert_play_event(&PlayEventUpsert::from(&update)).await {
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
                Err(e) => warn!("Failed to save the play event: {}", e),
            }
        });
    }
}

/// Sends one play to the server it came from, in the background. A failure only costs that
/// server its play count, so it is logged and not retried.
fn send_server_play(state: &AppState, play: ServerPlay) {
    let provider = crate::commands::integrations::search::provider_by_id(state, &play.provider_id);
    state.rt.spawn(async move {
        let Some(provider) = provider else {
            return;
        };
        let Some(server) = provider.server_sync() else {
            return;
        };
        if let Err(e) = server.report_play(&play.track_id, play.started_at).await {
            warn!(
                "Failed to send a play to {}: {}",
                provider.display_name(),
                e
            );
        }
    });
}

/// Ends the open play event as `interrupted` and writes it synchronously. Called from
/// `shutdown::on_exit` after [`stop_playback_ticker`], the same way the queue is saved.
pub fn flush_listening_on_exit(state: &AppState) {
    let (wall_secs, _) = wall_clock();
    let updates = LISTENING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .flush_all(EndReason::Interrupted, wall_secs);
    for update in updates {
        if let Err(e) = state
            .rt
            .block_on(state.db.upsert_play_event(&PlayEventUpsert::from(&update)))
        {
            warn!("Failed to save the play event on quit: {}", e);
        }
    }
}
