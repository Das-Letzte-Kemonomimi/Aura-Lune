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

mod emit;
mod listening;

use crate::AppState;
use crate::commands::playback::{
    PlaybackStatusDto, TickState, sync_desktop_playback_state, sync_mpris_from_queue_item,
    tick_status,
};
use crate::setup::autoplay::AutoplayFiller;
use crate::setup::silence_trim::SilenceTrimmer;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::PlaybackState;
use domain::listening::outro_ms;
use domain::queue::LoopMode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};

pub use emit::*;
pub use listening::*;

/// Event with a playback (GStreamer) error message for the UI: `{ "message": "…" }`.
pub const PLAYBACK_ERROR_EVENT: &str = "auralune://playback-error";
/// Tick interval while playing (smooth progress bar).
pub const TICK_PLAYING: Duration = Duration::from_millis(50);
/// Tick interval while paused / stopped.
pub const TICK_IDLE: Duration = Duration::from_millis(250);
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
static STOP_REQUESTED: AtomicBool = AtomicBool::new(false);
static TICK_IN_PROGRESS: Mutex<()> = Mutex::new(());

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
        warn!("Failed to start the playback status thread: {e}");
    }
}

fn run(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>().map(|s| s.inner().clone()) else {
        warn!("Playback ticker: no AppState, the loop did not start");
        return;
    };
    info!("Playback ticker started");
    let mut ticker = Ticker {
        app,
        state,
        started: Instant::now(),
        tick_state: TickState::for_app(),
        emitter: StatusEmitter::new(),
        track_watch: TrackChangeWatcher::default(),
        last_playback_state: None,
        end_watch: EndWatcher::default(),
        trimmer: SilenceTrimmer::default(),
        autoplay: AutoplayFiller::default(),
        prewarmer: Prewarmer::default(),
    };
    loop {
        let tick_guard = TICK_IN_PROGRESS.lock_safe();
        if is_stopping() {
            info!("Playback ticker stopped");
            return;
        }
        let pause = ticker.tick();
        drop(tick_guard);
        std::thread::sleep(pause);
    }
}

struct Ticker {
    app: AppHandle,
    state: AppState,
    started: Instant,
    tick_state: TickState,
    emitter: StatusEmitter,
    track_watch: TrackChangeWatcher,
    last_playback_state: Option<PlaybackState>,
    end_watch: EndWatcher,
    trimmer: SilenceTrimmer,
    autoplay: AutoplayFiller,
    prewarmer: Prewarmer,
}

impl Ticker {
    /// Does one tick and returns the pause before the next one.
    fn tick(&mut self) -> Duration {
        let mut errors = Vec::new();
        let tick = tick_status(&self.state, &mut self.tick_state, &mut errors);
        let status = &tick.status;
        for message in errors {
            let _ = self.app.emit(
                PLAYBACK_ERROR_EVENT,
                serde_json::json!({ "message": message }),
            );
        }
        let now_ms = self.started.elapsed().as_millis() as u64;

        *self.state.last_status.write_safe() = Some(Arc::clone(status));
        self.emitter.on_tick(&self.app, &self.state, status);
        self.save_session(status);
        // Asked again, because Play may have been pressed since this tick read the state.
        if self.end_watch.has_ended(status) && self.state.engine.state() == PlaybackState::Stopped {
            sync_desktop_playback_state(&self.state, PlaybackState::Stopped);
        }

        let outro_ms = outro_ms(
            track_duration_ms(status),
            tick.crossfade_ms,
            self.trimmer.audible_end_ms(),
        );
        record_listening(&self.app, &self.state, status, now_ms, outro_ms);

        let playing_uri = status.current_track.as_ref().map(|t| t.uri.as_str());
        self.state.providers.playing_uri.note(playing_uri);
        // During a load the position can still be the old track's, see `playback_sample`.
        if !status.is_loading {
            self.trimmer.on_tick(&self.state, &tick);
            self.autoplay
                .on_tick(&self.state, status, self.trimmer.audible_end_ms());
        }
        self.prewarmer.on_tick(&self.state, status);
        next_interval(status)
    }

    /// Saves the session, at once after a change of track or state. An automatic change of track
    /// is also passed on to the desktop and the saved queue.
    fn save_session(&mut self, status: &PlaybackStatusDto) {
        let previous_state = self.last_playback_state.replace(status.state);
        if self.track_watch.changed(status) {
            if let Some(item) = &status.current_track {
                sync_mpris_from_queue_item(item, &self.state);
            }
            crate::commands::queue::persist_queue_cursor(&self.state);
            self.state.session_saver.request_save();
        } else if previous_state.is_some_and(|previous| previous != status.state) {
            self.state.session_saver.request_save();
        } else if status.state == PlaybackState::Playing {
            self.state.session_saver.request_periodic_save();
        }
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
        let mut to_prewarm = upcoming_uris.clone();
        to_prewarm.retain(|uri| !self.prewarmed_uris.contains(uri));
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
