//! Which playback event the page gets, and when.

use super::*;
use crate::commands::playback::PlaybackProgressDto;
use crate::setup::window_activity::WindowActivity;

/// Name of the event carrying the playback status (`PlaybackStatusDto`).
pub const PLAYBACK_STATUS_EVENT: &str = "auralune://playback-status";
/// Name of the event carrying only what moves while a track plays ([`PlaybackProgressDto`]).
pub const PLAYBACK_PROGRESS_EVENT: &str = "auralune://playback-progress";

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

/// Sends the playback status to the page, as often as it is looked at.
pub(super) struct StatusEmitter {
    /// What the page shows. `None` when it needs a full status now.
    shown: Option<Arc<PlaybackStatusDto>>,
    status_at: Instant,
    any_at: Instant,
    activity: WindowActivity,
}

impl StatusEmitter {
    pub(super) fn new() -> Self {
        Self {
            shown: None,
            status_at: Instant::now(),
            any_at: Instant::now(),
            activity: WindowActivity::default(),
        }
    }

    pub(super) fn on_tick(
        &mut self,
        app: &AppHandle,
        state: &AppState,
        status: &Arc<PlaybackStatusDto>,
    ) {
        let activity = state.window_activity.current();
        if self.activity == WindowActivity::Hidden && activity != WindowActivity::Hidden {
            // Back in view: what the page shows can be a second old.
            self.shown = None;
        }
        self.activity = activity;
        let is_section_looped =
            activity != WindowActivity::Active && state.engine.has_section_loop();
        let since = SinceEmit {
            status: self.status_at.elapsed(),
            any: self.any_at.elapsed(),
        };
        let pace = emit_pace(activity, status, is_section_looped);
        match choose_emit(self.shown.as_deref(), status, since, pace) {
            Emit::Nothing => return,
            Emit::Progress => {
                let progress = PlaybackProgressDto {
                    position_ms: status.position_ms,
                    duration_ms: status.duration_ms,
                };
                let _ = app.emit(PLAYBACK_PROGRESS_EVENT, progress);
            }
            Emit::Status => {
                let _ = app.emit(PLAYBACK_STATUS_EVENT, status.as_ref());
                self.status_at = Instant::now();
            }
        }
        self.shown = Some(Arc::clone(status));
        self.any_at = Instant::now();
    }
}
