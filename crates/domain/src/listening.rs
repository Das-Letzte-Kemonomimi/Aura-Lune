//! Pure listening tracker: turns playback samples into play-event snapshots.
//!
//! The host feeds one [`PlaybackSample`] per playback tick; the tracker returns
//! [`PlayUpdate`]s, each an idempotent snapshot of one play event (one play of one queue item)
//! that the storage layer upserts by `play_key`. There is no I/O and no clock access, so every
//! rule is unit-testable with synthetic samples.
//!
//! Rules (each tunable is a named constant):
//! - listened time counts only while `playing`, and one increment is capped at [`MAX_TICK_GAP_MS`]
//!   (system sleep or a stalled thread does not add hours);
//! - an event is flushed every [`FLUSH_EVERY_MS`] of listened time, when it becomes counted, and
//!   when it ends;
//! - a position jump larger than the tick delta + [`SEEK_JUMP_SLACK_MS`] is a seek;
//! - a playing → not playing transition is a pause;
//! - the same item restarting under [`LOOP_RESTART_MAX_POS_MS`] after its end is a loop: the
//!   event is `completed` and a new one opens;
//! - an event is *counted* once the listened time reaches `min(15 s, 50 % of duration)`;
//! - a track the player leaves early by itself (crossfade, trailing silence) is `completed` from
//!   that point on.

use crate::queue::LoopMode;
use std::sync::atomic::{AtomicU64, Ordering};

/// Listened time between two flushes of an open event.
pub const FLUSH_EVERY_MS: u64 = 5_000;
/// Cap for one tick's listened increment.
pub const MAX_TICK_GAP_MS: u64 = 1_000;
/// Extra distance, on top of the tick delta, before a position change counts as a seek.
pub const SEEK_JUMP_SLACK_MS: u64 = 2_000;
/// A restart below this position, after the item's end, is a loop.
pub const LOOP_RESTART_MAX_POS_MS: u64 = 3_000;
/// Listened time that always counts as a play.
pub const PLAY_THRESHOLD_MAX_MS: u64 = 15_000;
/// An event ending in the last this-many ms of a track is `completed`.
pub const COMPLETED_TAIL_MS: u64 = 10_000;
/// An event ending past this share of the duration is `completed` (percent).
pub const COMPLETED_PERCENT: u64 = 90;
/// Below this listened time (and below half the duration) an unfinished event is `skipped`.
pub const SKIP_MAX_LISTENED_MS: u64 = 30_000;

/// Why an event ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndReason {
    Completed,
    Skipped,
    Stopped,
    Interrupted,
}

impl EndReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Skipped => "skipped",
            Self::Stopped => "stopped",
            Self::Interrupted => "interrupted",
        }
    }
}

/// How and where an event ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlayEnd {
    /// Wall-clock Unix seconds.
    pub at: i64,
    pub position_ms: u64,
    pub reason: EndReason,
}

/// One playback tick, as seen by the tracker.
#[derive(Debug, Clone, PartialEq)]
pub struct PlaybackSample {
    /// Monotonic milliseconds (any origin).
    pub now_ms: u64,
    /// Wall-clock Unix seconds.
    pub wall_secs: i64,
    /// Local UTC offset in minutes at `wall_secs`.
    pub utc_offset_min: i32,
    pub queue_item_id: Option<String>,
    /// Library track; `None` for streams and an empty queue (those are not recorded).
    pub track_id: Option<i64>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub playing: bool,
    pub shuffle: bool,
    pub loop_mode: LoopMode,
    pub dsp_engine: String,
    pub tempo_ratio: f64,
    pub pitch_semitones: f64,
    pub eq_enabled: bool,
    pub stems_active: bool,
    /// How long before the end the player moves on by itself; see [`outro_ms`].
    pub outro_ms: u64,
}

/// An upsert snapshot of one play event.
#[derive(Debug, Clone, PartialEq)]
pub struct PlayUpdate {
    pub play_key: String,
    pub track_id: i64,
    pub started_at: i64,
    pub utc_offset_min: i32,
    pub listened_ms: u64,
    pub track_duration_ms: u64,
    /// Set only on the final update of the event.
    pub end: Option<PlayEnd>,
    pub counted: bool,
    pub seek_count: u32,
    pub pause_count: u32,
    pub shuffle: bool,
    pub loop_mode: LoopMode,
    pub dsp_engine: String,
    pub tempo_ratio: f64,
    pub pitch_semitones: f64,
    pub eq_enabled: bool,
    pub stems_active: bool,
    /// This snapshot is the first one that reached the play threshold.
    pub became_counted: bool,
}

/// Listened time after which an event counts as a play.
pub fn play_threshold_ms(duration_ms: u64) -> u64 {
    if duration_ms == 0 {
        return PLAY_THRESHOLD_MAX_MS;
    }
    PLAY_THRESHOLD_MAX_MS.min(duration_ms / 2)
}

/// Position from which leaving a track counts as having finished it.
pub fn completed_position_ms(duration_ms: u64) -> u64 {
    let tail = duration_ms.saturating_sub(COMPLETED_TAIL_MS);
    let share = duration_ms * COMPLETED_PERCENT / 100;
    tail.max(share)
}

/// How much of a track's end the player leaves out by itself: the trailing silence it cuts
/// (`audible_end_ms` is where the sound stops, when trimming is on) plus the crossfade into the
/// next track.
pub fn outro_ms(duration_ms: u64, crossfade_ms: u64, audible_end_ms: Option<u64>) -> u64 {
    let silence = audible_end_ms.map_or(0, |end| duration_ms.saturating_sub(end));
    silence + crossfade_ms.min(duration_ms / 2)
}

/// Classifies how an event ended when it was left on a track change or stop.
pub fn classify_end(end_position_ms: u64, listened_ms: u64, duration_ms: u64) -> EndReason {
    if duration_ms > 0 && end_position_ms >= completed_position_ms(duration_ms) {
        return EndReason::Completed;
    }
    if listened_ms < SKIP_MAX_LISTENED_MS.min(duration_ms / 2) {
        return EndReason::Skipped;
    }
    EndReason::Stopped
}

static KEY_COUNTER: AtomicU64 = AtomicU64::new(0);

fn new_play_key(wall_secs: i64, now_ms: u64) -> String {
    let n = KEY_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{wall_secs}-{now_ms}-{n}")
}

#[derive(Debug)]
struct ActiveEvent {
    play_key: String,
    track_id: i64,
    /// Wall-clock start and the UTC offset then. `None` until the first playing tick, so a track
    /// that only sat paused has no start.
    started: Option<(i64, i32)>,
    listened_ms: u64,
    unflushed_ms: u64,
    /// The last duration that was known, 0 while none was.
    duration_ms: u64,
    seek_count: u32,
    pause_count: u32,
    counted: bool,
    /// The latest tick: the context of an event may change while its track plays.
    last: PlaybackSample,
}

impl ActiveEvent {
    fn open(sample: &PlaybackSample, track_id: i64) -> Self {
        Self {
            play_key: new_play_key(sample.wall_secs, sample.now_ms),
            track_id,
            started: None,
            listened_ms: 0,
            unflushed_ms: 0,
            duration_ms: sample.duration_ms,
            seek_count: 0,
            pause_count: 0,
            counted: false,
            last: sample.clone(),
        }
    }

    fn near_end(&self) -> bool {
        let mut from = completed_position_ms(self.duration_ms);
        if self.last.outro_ms > 0 {
            // The last sample before the change can be one tick old.
            let moves_on = self
                .duration_ms
                .saturating_sub(self.last.outro_ms + MAX_TICK_GAP_MS);
            from = from.min(moves_on);
        }
        self.duration_ms > 0 && self.last.position_ms >= from
    }

    /// What to store of the event now: nothing before any of it was heard.
    fn snapshot(&mut self, end: Option<PlayEnd>, became_counted: bool) -> Option<PlayUpdate> {
        let (started_at, utc_offset_min) = self.started?;
        if self.listened_ms == 0 {
            return None;
        }
        self.unflushed_ms = 0;
        Some(PlayUpdate {
            play_key: self.play_key.clone(),
            track_id: self.track_id,
            started_at,
            utc_offset_min,
            listened_ms: self.listened_ms,
            track_duration_ms: self.duration_ms,
            end,
            counted: self.counted,
            seek_count: self.seek_count,
            pause_count: self.pause_count,
            shuffle: self.last.shuffle,
            loop_mode: self.last.loop_mode,
            dsp_engine: self.last.dsp_engine.clone(),
            tempo_ratio: self.last.tempo_ratio,
            pitch_semitones: self.last.pitch_semitones,
            eq_enabled: self.last.eq_enabled,
            stems_active: self.last.stems_active,
            became_counted,
        })
    }
}

/// Stateful tracker: one open event at a time.
#[derive(Debug, Default)]
pub struct ListeningTracker {
    active: Option<ActiveEvent>,
    last_now_ms: Option<u64>,
}

impl ListeningTracker {
    pub const fn new() -> Self {
        Self {
            active: None,
            last_now_ms: None,
        }
    }

    /// Consumes one tick. Returns the snapshots to persist (usually none).
    pub fn on_sample(&mut self, sample: &PlaybackSample) -> Vec<PlayUpdate> {
        let raw_delta = self
            .last_now_ms
            .map_or(0, |last| sample.now_ms.saturating_sub(last));
        self.last_now_ms = Some(sample.now_ms);
        let elapsed = raw_delta.min(MAX_TICK_GAP_MS);
        let mut out = Vec::new();

        let Some(track_id) = sample.track_id.filter(|_| sample.queue_item_id.is_some()) else {
            out.extend(self.finish_active(sample.wall_secs, None));
            return out;
        };

        if let Some(active) = &self.active {
            let same_item =
                active.track_id == track_id && active.last.queue_item_id == sample.queue_item_id;
            let restarted = active.near_end()
                && sample.position_ms < LOOP_RESTART_MAX_POS_MS
                && sample.position_ms < active.last.position_ms;
            if !same_item {
                out.extend(self.finish_active(sample.wall_secs, None));
            } else if restarted {
                out.extend(self.finish_active(sample.wall_secs, Some(EndReason::Completed)));
            }
        }
        let Some(active) = self.active.as_mut() else {
            // A fresh event: this tick only anchors it, so no time is credited yet.
            self.active = Some(ActiveEvent::open(sample, track_id));
            return out;
        };

        let jump = active.last.position_ms.abs_diff(sample.position_ms);
        if jump > raw_delta + SEEK_JUMP_SLACK_MS {
            active.seek_count += 1;
        }
        if active.last.playing && !sample.playing {
            active.pause_count += 1;
        }
        if sample.duration_ms > 0 {
            active.duration_ms = sample.duration_ms;
        }
        active.last.clone_from(sample);

        if sample.playing {
            active
                .started
                .get_or_insert((sample.wall_secs, sample.utc_offset_min));
            active.listened_ms += elapsed;
            active.unflushed_ms += elapsed;
        }

        let became_counted =
            !active.counted && active.listened_ms >= play_threshold_ms(active.duration_ms);
        active.counted |= became_counted;
        if became_counted || active.unflushed_ms >= FLUSH_EVERY_MS {
            out.extend(active.snapshot(None, became_counted));
        }
        out
    }

    /// Ends the open event with `reason` (shutdown → [`EndReason::Interrupted`]).
    pub fn flush_all(&mut self, reason: EndReason, wall_secs: i64) -> Vec<PlayUpdate> {
        self.last_now_ms = None;
        self.finish_active(wall_secs, Some(reason))
            .into_iter()
            .collect()
    }

    /// Closes the open event; `reason = None` classifies it from its position and listened time.
    fn finish_active(&mut self, wall_secs: i64, reason: Option<EndReason>) -> Option<PlayUpdate> {
        let mut active = self.active.take()?;
        let position_ms = active.last.position_ms;
        let reason = reason.unwrap_or_else(|| {
            if active.near_end() {
                return EndReason::Completed;
            }
            classify_end(position_ms, active.listened_ms, active.duration_ms)
        });
        let end = PlayEnd {
            at: wall_secs,
            position_ms,
            reason,
        };
        active.snapshot(Some(end), false)
    }
}
