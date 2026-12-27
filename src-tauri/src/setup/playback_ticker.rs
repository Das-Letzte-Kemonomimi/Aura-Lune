//! Backend playback status loop.
//!
//! Previously the GStreamer bus (end of track, move to the next one, loop) was drained
//! only when the frontend called `get_status`. A WebView hidden in the tray or throttled
//! therefore stopped the move from track to track.
//!
//! The ticker runs on its own thread, independent of the UI, and on every tick:
//! 1. builds the status through [`tick_status`] (drains the bus, updates Waybar),
//! 2. remembers it as the snapshot returned by the `get_status` command,
//! 3. emits [`PLAYBACK_STATUS_EVENT`] when something changed, else the small
//!    [`PLAYBACK_PROGRESS_EVENT`],
//! 4. syncs MPRIS after an automatic track change, and tells the desktop when playback ends,
//! 5. records play events (listening time, skips, play counts) through the pure
//!    [`ListeningTracker`] and persists them idempotently,
//! 6. applies silence trimming at the start and end of a track (when enabled),
//! 7. fills the queue with similar tracks before it runs out (Autoplay).

use crate::AppState;
use crate::commands::playback::{
    PlaybackProgressDto, PlaybackStatusDto, TickState, sync_desktop_playback_state,
    sync_mpris_from_queue_item, tick_status,
};
use crate::setup::autoplay::AutoplayFiller;
use crate::setup::server_plays::{ServerPlay, ServerPlayWatch};
use crate::setup::silence_trim::SilenceTrimmer;
use crate::setup::window_activity::WindowActivity;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::PlaybackState;
use domain::listening::{EndReason, ListeningTracker, PlaybackSample, outro_ms};
use domain::queue::LoopMode;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use storage::PlayEventUpsert;
use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};

/// Name of the event carrying the playback status (`PlaybackStatusDto`).
pub const PLAYBACK_STATUS_EVENT: &str = "auralune://playback-status";
/// Name of the event carrying only what moves while a track plays ([`PlaybackProgressDto`]).
pub const PLAYBACK_PROGRESS_EVENT: &str = "auralune://playback-progress";
/// Event with a playback (GStreamer) error message for the UI: `{ "message": "…" }`.
pub const PLAYBACK_ERROR_EVENT: &str = "auralune://playback-error";
/// Emitted when a play first reaches the play threshold:
/// `{ "track_id", "play_count", "last_played_at" }`.
pub const PLAY_RECORDED_EVENT: &str = "auralune://play-recorded";

/// Tick interval while playing (smooth progress bar).
pub const TICK_PLAYING: Duration = Duration::from_millis(50);
/// Tick interval while paused / stopped.
pub const TICK_IDLE: Duration = Duration::from_millis(250);
/// Keepalive interval, and the only status while nobody can see the window.
pub const EMIT_KEEPALIVE: Duration = Duration::from_secs(1);
/// Progress interval while the window is in the background: every second tick, with room for a
/// tick that comes a little early.
pub const EMIT_BACKGROUND: Duration = Duration::from_millis(90);
/// The page stops at the end of a track for the sleep timer, so it follows the last seconds closely.
const TRACK_END_WINDOW_MS: u64 = 3_000;

/// What to send to the frontend on this tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Emit {
    Nothing,
    /// [`PLAYBACK_PROGRESS_EVENT`]
    Progress,
    /// [`PLAYBACK_STATUS_EVENT`]
    Status,
}

/// How closely the page follows the position.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmitPace {
    /// Every tick.
    Live,
    /// At [`EMIT_BACKGROUND`]; other changes still go out at once.
    Relaxed,
    /// Only the status once a second.
    Keepalive,
}

/// Picks the pace. The page itself jumps back at the end of an A-B loop, times the metronome of
/// practice mode (which runs inside a loop) and ends the sleep timer with the track, so those get
/// every tick even when nobody can see the window.
pub fn emit_pace(
    activity: WindowActivity,
    status: &PlaybackStatusDto,
    is_section_looped: bool,
) -> EmitPace {
    let is_ending = status.duration_ms.is_some_and(|duration| {
        duration > 0 && status.position_ms + TRACK_END_WINDOW_MS >= duration
    });
    match activity {
        WindowActivity::Active => EmitPace::Live,
        _ if status.state == PlaybackState::Playing && (is_section_looped || is_ending) => {
            EmitPace::Live
        }
        WindowActivity::Background => EmitPace::Relaxed,
        WindowActivity::Hidden => EmitPace::Keepalive,
    }
}

/// Time since the last events the page got.
#[derive(Debug, Clone, Copy)]
pub struct SinceEmit {
    pub status: Duration,
    /// Since an event of either kind.
    pub any: Duration,
}

/// Picks the event for this tick.
///
/// `prev` is what the frontend knows (the status behind the last event of either kind), or `None`
/// when it needs a full status now. The full status goes out when something other than the
/// position changed, and at least once a second. `pace` thins this out.
pub fn choose_emit(
    prev: Option<&PlaybackStatusDto>,
    next: &PlaybackStatusDto,
    since: SinceEmit,
    pace: EmitPace,
) -> Emit {
    let Some(prev) = prev else {
        return Emit::Status;
    };
    if since.status >= EMIT_KEEPALIVE {
        return Emit::Status;
    }
    if pace == EmitPace::Keepalive {
        return Emit::Nothing;
    }
    if !next.same_except_live(prev) {
        return Emit::Status;
    }
    let is_due = pace == EmitPace::Live || since.any >= EMIT_BACKGROUND;
    if is_due && next.position_ms != prev.position_ms {
        return Emit::Progress;
    }
    Emit::Nothing
}

/// Notices when playback ended by itself, such as after the last track of the queue. Buttons and
/// media keys tell the desktop themselves; nobody else does it here.
#[derive(Debug, Default)]
pub struct EndWatcher {
    has_played: bool,
    stopped_ticks: u8,
}

impl EndWatcher {
    /// Between two tracks the player counts as stopped for a moment, so one tick is not enough.
    const TICKS: u8 = 2;

    /// `true` once for each time playback ended. A track restored at startup has not played.
    pub fn has_ended(&mut self, status: &PlaybackStatusDto) -> bool {
        if status.state != PlaybackState::Stopped || status.is_loading {
            self.has_played |= status.state != PlaybackState::Stopped;
            self.stopped_ticks = 0;
            return false;
        }
        if !self.has_played {
            return false;
        }
        self.stopped_ticks += 1;
        if self.stopped_ticks < Self::TICKS {
            return false;
        }
        *self = Self::default();
        true
    }
}

/// Ticker stop flag and the lock of the running tick: [`stop_playback_ticker`] waits until
/// the current tick ends, so after it returns the ticker no longer writes the Waybar status.
static STOP_REQUESTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static TICK_IN_PROGRESS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Stops the ticker (when the app quits) and waits for the running tick to finish.
pub fn stop_playback_ticker() {
    STOP_REQUESTED.store(true, Ordering::SeqCst);
    drop(TICK_IN_PROGRESS.lock_safe());
}

/// Whether the app is quitting, so background work must not touch the engine any more.
pub(crate) fn is_stopping() -> bool {
    STOP_REQUESTED.load(Ordering::SeqCst)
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
    let mut end_watch = EndWatcher::default();
    let mut trimmer = SilenceTrimmer::default();
    let mut autoplay = AutoplayFiller::default();
    let mut prewarmer = Prewarmer::default();
    let mut tick_state = TickState::for_app();
    let mut last_emitted: Option<Arc<PlaybackStatusDto>> = None;
    let mut last_status_at = Instant::now();
    let mut last_emit_at = Instant::now();
    let mut last_activity = WindowActivity::default();
    let mut last_playback_state: Option<PlaybackState> = None;

    let mut errors = Vec::new();
    loop {
        let tick_guard = TICK_IN_PROGRESS.lock_safe();
        if is_stopping() {
            info!("Playback ticker stopped");
            return;
        }
        let tick = tick_status(&state, &mut tick_state, &mut errors);
        let status = &tick.status;
        for message in errors.drain(..) {
            let _ = app.emit(
                PLAYBACK_ERROR_EVENT,
                serde_json::json!({ "message": message }),
            );
        }
        let now_ms = started.elapsed().as_millis() as u64;

        *state.last_status.write_safe() = Some(Arc::clone(status));

        let activity = state.window_activity.current();
        if last_activity == WindowActivity::Hidden && activity != WindowActivity::Hidden {
            // Back in view: what the page shows can be a second old.
            last_emitted = None;
        }
        last_activity = activity;
        let is_section_looped =
            activity != WindowActivity::Active && state.engine.has_section_loop();
        let emit = choose_emit(
            last_emitted.as_deref(),
            status,
            SinceEmit {
                status: last_status_at.elapsed(),
                any: last_emit_at.elapsed(),
            },
            emit_pace(activity, status, is_section_looped),
        );
        match emit {
            Emit::Nothing => {}
            Emit::Progress => {
                let progress = PlaybackProgressDto {
                    position_ms: status.position_ms,
                    duration_ms: status.duration_ms,
                };
                let _ = app.emit(PLAYBACK_PROGRESS_EVENT, progress);
            }
            Emit::Status => {
                let _ = app.emit(PLAYBACK_STATUS_EVENT, status.as_ref());
                last_status_at = Instant::now();
            }
        }
        if emit != Emit::Nothing {
            last_emitted = Some(Arc::clone(status));
            last_emit_at = Instant::now();
        }

        if track_watch.changed(status) {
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
        // Asked again, because Play may have been pressed since this tick read the state.
        if end_watch.has_ended(status) && state.engine.state() == PlaybackState::Stopped {
            sync_desktop_playback_state(&state, PlaybackState::Stopped);
        }

        let outro_ms = outro_ms(
            track_duration_ms(status),
            tick.crossfade_ms,
            trimmer.audible_end_ms(),
        );
        record_listening(&app, &state, status, now_ms, outro_ms);

        let playing_uri = status.current_track.as_ref().map(|t| t.uri.as_str());
        state.providers.playing_uri.note(playing_uri);
        // During a load the position can still be the old track's, see `playback_sample`.
        if !status.is_loading {
            trimmer.on_tick(&state, &tick);
            autoplay.on_tick(&state, status, trimmer.audible_end_ms());
        }
        prewarmer.on_tick(&state, status);
        drop(tick_guard);

        std::thread::sleep(next_interval(status));
    }
}

/// Pause before the next tick. A track counts as stopped while it loads, and it is about to play.
pub fn next_interval(status: &PlaybackStatusDto) -> Duration {
    if status.state == PlaybackState::Playing || status.is_loading {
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

/// Everything that decides which tracks come next.
type UpcomingKey = (u64, Option<usize>, usize, bool, LoopMode);

/// Pre-warms up to two upcoming queued `auralune-provider://` items shortly after playback starts
/// so manual skips and automatic track transitions stay smooth without cold stalls.
#[derive(Default)]
struct Prewarmer {
    /// The queue state looked at last. The queue is read again only when it changes.
    seen: Option<UpcomingKey>,
    prewarmed_uris: Vec<String>,
}

impl Prewarmer {
    fn on_tick(&mut self, state: &AppState, status: &PlaybackStatusDto) {
        if is_stopping()
            || !prewarm_wanted(
                status,
                state.providers.cache_enabled.load(Ordering::Relaxed),
            )
        {
            return;
        }
        let key = (
            status.queue_items_revision,
            status.current_index,
            status.shuffle_cursor,
            status.shuffle,
            status.loop_mode,
        );
        if self.seen.replace(key) == Some(key) {
            return;
        }
        let upcoming_uris: Vec<String> = state.engine.with_queue(|q| {
            if q.loop_mode == LoopMode::Track {
                return Vec::new();
            }
            q.peek_upcoming(PREWARM_LOOKAHEAD)
                .into_iter()
                .map(|it| it.uri.clone())
                .filter(|uri| uri.starts_with("auralune-provider://"))
                .collect()
        });
        let to_prewarm: Vec<String> = upcoming_uris
            .iter()
            .filter(|uri| !self.prewarmed_uris.contains(uri))
            .cloned()
            .collect();
        self.prewarmed_uris = upcoming_uris;
        if to_prewarm.is_empty() {
            return;
        }
        let st = state.clone();
        state.rt.spawn(async move {
            for uri in to_prewarm {
                crate::commands::integrations::prewarm_provider_uri(&st, &uri).await;
            }
        });
    }
}

/// Detects a change of the current queue item (by `id`), including the automatic move after EOS.
#[derive(Debug, Default)]
pub struct TrackChangeWatcher {
    last_id: Option<String>,
}

impl TrackChangeWatcher {
    /// Returns `true` on the first tick with a different track than before.
    pub fn changed(&mut self, status: &PlaybackStatusDto) -> bool {
        let id = status.current_track.as_ref().map(|t| t.id.as_str());
        if id == self.last_id.as_deref() {
            return false;
        }
        let is_first_observation = self.last_id.is_none();
        self.last_id = id.map(str::to_string);
        // The first read after start-up is the state restored from the session, so MPRIS is not overwritten.
        !is_first_observation
    }
}

/// The one tracker. It lives in a static (like the stop flag) so that `shutdown::on_exit` can
/// flush the open event after the ticker has stopped.
static LISTENING: std::sync::Mutex<ListeningTracker> =
    std::sync::Mutex::new(ListeningTracker::new());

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
static SERVER_PLAYS: std::sync::Mutex<ServerPlayWatch> =
    std::sync::Mutex::new(ServerPlayWatch::new());

/// Current wall-clock Unix seconds and the local UTC offset in minutes.
fn wall_clock() -> (i64, i32) {
    let now = chrono::Local::now();
    (now.timestamp(), now.offset().local_minus_utc() / 60)
}

/// The engine's duration, or the one in the queue until the engine knows it.
fn track_duration_ms(status: &PlaybackStatusDto) -> u64 {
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
fn record_listening(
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
    let mut sample = playback_sample(status, now_ms, wall_secs, utc_offset_min);
    sample.outro_ms = outro_ms;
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
        let db = state.db.clone();
        let app = app.clone();
        state.rt.spawn(async move {
            let _writes = PLAY_WRITES.lock().await;
            if PLAY_RESETS.load(Ordering::Relaxed) != resets {
                return;
            }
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
    let task_state = state.clone();
    state.rt.spawn(async move {
        let provider =
            crate::commands::integrations::search::provider_by_id(&task_state, &play.provider_id);
        let Some(provider) = provider.await else {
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
                warn!("Failed to save the play event on quit: {}", e);
            }
        }
    });
}
