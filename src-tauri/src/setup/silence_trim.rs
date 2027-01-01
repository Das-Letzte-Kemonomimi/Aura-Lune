//! Skipping silence at the start and end of tracks (Silence Trimming).
//!
//! Called from the playback status loop ([`super::playback_ticker`]):
//! - on a track change, detects the silence bounds in the background (`audio_engine::detect_silence_bounds`)
//!   and stores them in the database (`track_silence_bounds`), so later plays do not decode the file;
//!   when the seekbar waveform is not cached either, one decode builds both
//!   (`audio_engine::analyze_waveform_and_silence`), keeps the waveform's detail in memory, and
//!   the waveform request waits for it,
//! - at the start of playback, seeks past the leading silence,
//! - on reaching the trailing silence, seeks to just before the end of the file; the rest
//!   (repeat, "stop after current", crossfade, next track) is handled by the engine's normal EOS path.
//!
//! Why not the GStreamer `cutter` element: it only handles S8/S16 (it would break the
//! F32 / bit-perfect path), and dropping buffers on a synchronised output does not shorten playback.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::playback::{
    Tick, seek_internal, skip_to_track_end_internal, track_loop_count,
};
use crate::commands::waveform::{
    DEFAULT_WAVEFORM_BUCKETS, WaveformCacheState, WaveformJob, cached_waveform, file_mtime_secs,
    store_waveform,
};
use crate::setup::playback_ticker::is_stopping;
use domain::PlaybackState;
use domain::queue::QueueItem;
use domain::silence::{Overlap, SilenceBounds, TrimAction, trim_action};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use storage::{Database, TrackRecord};
use tokio::sync::oneshot;
use tracing::{debug, info, warn};

/// How far before the end of the file to seek when skipping trailing silence (triggers the normal EOS).
const FINISH_SEEK_BEFORE_END_MS: u64 = 40;

/// What is known of the silence in the current track.
#[derive(Debug, Default)]
enum Detection {
    #[default]
    NotStarted,
    Running {
        found: oneshot::Receiver<SilenceBounds>,
        /// Stops the decoding after a track or threshold change.
        cancel: Arc<AtomicBool>,
    },
    Done(SilenceBounds),
}

#[derive(Debug, Default)]
pub struct SilenceTrimmer {
    /// The track and threshold that the fields below belong to.
    track: Option<(String, f64)>,
    detection: Detection,
    leading_done: bool,
    /// The track started as a crossfade.
    overlapped: bool,
    finished: bool,
    /// `track_loop_count` as last seen: a change means the track started over.
    loops_seen: u64,
    /// Set while a jump runs in the background. Kept across tracks.
    jumping: Arc<AtomicBool>,
}

impl SilenceTrimmer {
    /// Where the current track stops being audible, once detected (trimming enabled only).
    pub fn audible_end_ms(&self) -> Option<u64> {
        match &self.detection {
            Detection::Done(bounds) => bounds.end_ms,
            Detection::NotStarted | Detection::Running { .. } => None,
        }
    }

    pub fn on_tick(&mut self, state: &AppState, tick: &Tick) {
        let config = tick.silence_trimming;
        let status = &tick.status;
        if !config.enabled {
            if self.track.is_some() {
                self.reset(None);
            }
            return;
        }
        let Some(item) = status.current_track.as_ref() else {
            return;
        };

        // Changing the threshold mid-track restarts detection.
        let is_same = self
            .track
            .as_ref()
            .is_some_and(|(id, threshold)| *id == item.id && *threshold == config.threshold_db);
        if !is_same {
            self.reset(Some((item.id.clone(), config.threshold_db)));
        }
        self.note_loops(track_loop_count());
        if is_stream(&item.uri) {
            return;
        }

        if matches!(self.detection, Detection::NotStarted) && status.state != PlaybackState::Stopped
        {
            self.start_detection(state, item, status.duration_ms, config.threshold_db);
        }
        if let Detection::Running { found, .. } = &mut self.detection
            && let Ok(bounds) = found.try_recv()
        {
            self.detection = Detection::Done(bounds);
        }
        // Noted on every tick: the crossfade may be over before the bounds are known.
        self.overlapped |= tick.is_overlapping;

        let Detection::Done(bounds) = self.detection else {
            return;
        };
        if status.state != PlaybackState::Playing || self.jumping.load(Ordering::Acquire) {
            return;
        }
        let duration_ms = status.duration_ms.unwrap_or(item.duration_ms);

        match trim_action(
            status.position_ms,
            duration_ms,
            &bounds,
            self.leading_done,
            self.overlap(tick.is_overlapping),
        ) {
            Some(TrimAction::SeekTo(target)) => {
                info!(
                    "Skipping leading silence: {} ms → {} ms",
                    status.position_ms, target
                );
                self.leading_done = true;
                self.jump(state, &item.id, "leading", move |state| {
                    seek_internal(state, target, true)
                });
            }
            // An A-B loop jumps back before the end, and the engine would refuse the jump.
            Some(TrimAction::FinishTrack) if !self.finished && !state.engine.has_section_loop() => {
                info!(
                    "Skipping trailing silence from {} ms (track: {} ms)",
                    status.position_ms, duration_ms
                );
                self.finished = true;
                let target = duration_ms.saturating_sub(FINISH_SEEK_BEFORE_END_MS);
                self.jump(state, &item.id, "trailing", move |state| {
                    skip_to_track_end_internal(state, target)
                });
            }
            _ => {}
        }

        // After the first seconds of a track the leading silence is no longer corrected
        // (e.g. when the user deliberately seeks back to the very start).
        if status.position_ms > bounds.start_ms {
            self.leading_done = true;
        }
    }

    fn overlap(&self, is_overlapping: bool) -> Overlap {
        if is_overlapping {
            Overlap::Active
        } else if self.overlapped {
            Overlap::Over
        } else {
            Overlap::None
        }
    }

    /// Runs a jump on a blocking thread: a seek fades and waits for GStreamer, and the ticker
    /// must keep going meanwhile. Does nothing when another track plays by then.
    fn jump(
        &self,
        state: &AppState,
        item_id: &str,
        which: &'static str,
        seek: impl FnOnce(&AppState) -> Result<(), CommandError> + Send + 'static,
    ) {
        self.jumping.store(true, Ordering::Release);
        let jumping = Arc::clone(&self.jumping);
        let task_state = state.clone();
        let item_id = item_id.to_string();
        state.rt.spawn_blocking(move || {
            let is_current = task_state
                .engine
                .current_item()
                .is_some_and(|item| item.id == item_id);
            if is_current
                && !is_stopping()
                && let Err(e) = seek(&task_state)
            {
                warn!("Failed to skip the {which} silence: {e}");
            }
            jumping.store(false, Ordering::Release);
        });
    }

    /// A repeated track keeps its queue row, so nothing else says that it plays from the start
    /// again: its silence is skipped on every pass. The bounds stay, they are the same file.
    fn note_loops(&mut self, loops: u64) {
        if std::mem::replace(&mut self.loops_seen, loops) == loops {
            return;
        }
        self.leading_done = false;
        self.overlapped = false;
        self.finished = false;
    }

    fn reset(&mut self, track: Option<(String, f64)>) {
        if let Detection::Running { cancel, .. } = &self.detection {
            cancel.store(true, Ordering::Relaxed);
        }
        *self = Self {
            track,
            loops_seen: self.loops_seen,
            jumping: Arc::clone(&self.jumping),
            ..Self::default()
        };
    }

    fn start_detection(
        &mut self,
        state: &AppState,
        item: &QueueItem,
        duration_ms: Option<u64>,
        threshold_db: f64,
    ) {
        let (send, found) = oneshot::channel();
        let job = DetectionJob {
            uri: item.uri.clone(),
            track_id: item.track_id,
            threshold_db,
            expected_ms: duration_ms.or(Some(item.duration_ms)).filter(|d| *d > 0),
            cancel: Arc::new(AtomicBool::new(false)),
        };
        self.detection = Detection::Running {
            found,
            cancel: job.cancel.clone(),
        };
        let (db, waveform_cache) = (state.db.clone(), state.waveform_cache.clone());
        state.rt.spawn(async move {
            if let Some(bounds) = find_bounds(&db, &waveform_cache, &job).await {
                let _ = send.send(bounds);
            }
        });
    }
}

#[derive(Clone)]
struct DetectionJob {
    uri: String,
    track_id: Option<i64>,
    threshold_db: f64,
    expected_ms: Option<u64>,
    cancel: Arc<AtomicBool>,
}

/// The silence bounds from the database, or else from the file. `None` when cancelled.
async fn find_bounds(
    db: &Arc<Database>,
    waveform_cache: &Arc<WaveformCacheState>,
    job: &DetectionJob,
) -> Option<SilenceBounds> {
    let uri = &job.uri;
    // Claimed first, so that the frontend's waveform request for the new track waits for this
    // decode instead of starting its own. Released (dropped) as soon as it is clear the waveform
    // is not needed from here.
    let waveform_job = claim_waveform(waveform_cache, uri).await;
    let track = match job.track_id {
        Some(id) => db.get_track_by_id(id).await.ok().flatten(),
        None => None,
    };

    if let Some(cached) = cached_bounds(db, job, track.as_ref()).await {
        return Some(cached);
    }

    let detected = detect_bounds(db, waveform_cache, job, waveform_job).await;
    if job.cancel.load(Ordering::Relaxed) {
        debug!("Silence detection cancelled (track changed): {uri}");
        return None;
    }
    let detected = detected.unwrap_or_else(|e| {
        warn!("Silence detection failed for {uri}: {e}");
        None
    });
    // A track with no detectable sound (or an analysis error): skip nothing and do not retry
    // detection until the track changes.
    let Some(bounds) = detected else {
        return Some(SilenceBounds {
            start_ms: 0,
            end_ms: None,
        });
    };
    if let Some(track) = &track {
        save_bounds(db, job, track, &bounds).await;
    }
    Some(bounds)
}

async fn cached_bounds(
    db: &Database,
    job: &DetectionJob,
    track: Option<&TrackRecord>,
) -> Option<SilenceBounds> {
    let track = track?;
    let cached = db
        .get_silence_bounds(track.id, job.threshold_db, track.modified_time)
        .await;
    cached.ok().flatten()
}

async fn save_bounds(
    db: &Database,
    job: &DetectionJob,
    track: &TrackRecord,
    bounds: &SilenceBounds,
) {
    let saved = db
        .save_silence_bounds(track.id, job.threshold_db, track.modified_time, bounds)
        .await;
    if let Err(e) = saved {
        warn!("Failed to save the silence bounds: {e}");
    }
}

async fn claim_waveform(
    waveform_cache: &Arc<WaveformCacheState>,
    uri: &str,
) -> Option<(PathBuf, WaveformJob)> {
    let path = audio_engine::uri::local_path(uri);
    let path = domain::paths::strip_verbatim_prefix(tokio::fs::canonicalize(path).await.ok()?);
    let job = waveform_cache.begin_job(&path)?;
    Some((path, job))
}

/// Detects the silence bounds; when `waveform_job` is held and the seekbar waveform of this file
/// is not cached, the same decode also builds and stores the waveform.
async fn detect_bounds(
    db: &Arc<Database>,
    waveform_cache: &WaveformCacheState,
    job: &DetectionJob,
    waveform_job: Option<(PathBuf, WaveformJob)>,
) -> Result<Option<SilenceBounds>, CommandError> {
    let decode = job.clone();
    let track_id = job.track_id;
    let Some((path, mtime, _held)) =
        missing_waveform(db, waveform_cache, track_id, waveform_job).await
    else {
        let bounds = tokio::task::spawn_blocking(move || {
            audio_engine::detect_silence_bounds(
                &decode.uri,
                decode.threshold_db,
                decode.expected_ms,
                Some(&decode.cancel),
            )
        })
        .await??;
        return Ok(bounds);
    };

    debug!(
        "One decode for the waveform and the silence bounds: {}",
        job.uri
    );
    let result = tokio::task::spawn_blocking(move || {
        audio_engine::analyze_waveform_and_silence(
            &decode.uri,
            DEFAULT_WAVEFORM_BUCKETS,
            decode.track_id,
            decode.threshold_db,
            decode.expected_ms,
            Some(&decode.cancel),
        )
    })
    .await??;
    if let Some(detail) = result.detail {
        waveform_cache.write_detail(path.clone(), mtime, Arc::new(detail));
    }
    if let Some(waveform) = &result.waveform {
        store_waveform(
            db,
            waveform_cache,
            track_id,
            path,
            mtime,
            DEFAULT_WAVEFORM_BUCKETS,
            waveform,
        )
        .await;
    }
    Ok(result.silence?)
}

/// The file whose waveform is still to be made, with its modification time. Its claim is given
/// up when the waveform is cached already.
async fn missing_waveform(
    db: &Arc<Database>,
    waveform_cache: &WaveformCacheState,
    track_id: Option<i64>,
    waveform_job: Option<(PathBuf, WaveformJob)>,
) -> Option<(PathBuf, i64, WaveformJob)> {
    let (path, job) = waveform_job?;
    let mtime = file_mtime_secs(&path).await;
    let cached = cached_waveform(
        db,
        waveform_cache,
        track_id,
        &path,
        mtime,
        DEFAULT_WAVEFORM_BUCKETS,
    )
    .await;
    cached.is_none().then_some((path, mtime, job))
}

fn is_stream(uri: &str) -> bool {
    uri.starts_with("http://")
        || uri.starts_with("https://")
        || uri.starts_with("auralune-provider://")
}

#[cfg(test)]
#[path = "silence_trim_test.rs"]
mod tests;
