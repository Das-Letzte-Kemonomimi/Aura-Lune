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
use audio_engine::sync::LockExt;
use domain::PlaybackState;
use domain::silence::{Overlap, SilenceBounds, TrimAction, trim_action};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tracing::{debug, info, warn};

/// How far before the end of the file to seek when skipping trailing silence (triggers the normal EOS).
const FINISH_SEEK_BEFORE_END_MS: u64 = 40;

/// Detection result delivered from the background task.
type DetectionSlot = Arc<Mutex<Option<Option<SilenceBounds>>>>;

#[derive(Debug, Default)]
pub struct SilenceTrimmer {
    /// The track and threshold that the fields below belong to.
    track: Option<(String, f64)>,
    bounds: Option<SilenceBounds>,
    detection: Option<DetectionSlot>,
    /// Cancels decoding of the previous track after a track or threshold change.
    cancel: Option<Arc<AtomicBool>>,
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
        self.bounds.and_then(|bounds| bounds.end_ms)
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

        if self.detection.is_none()
            && self.bounds.is_none()
            && status.state != PlaybackState::Stopped
        {
            self.start_detection(state, item, status.duration_ms, config.threshold_db);
        }
        self.collect_detection();
        // Noted on every tick: the crossfade may be over before the bounds are known.
        let overlap = if tick.is_overlapping {
            self.overlapped = true;
            Overlap::Active
        } else if self.overlapped {
            Overlap::Over
        } else {
            Overlap::None
        };

        let Some(bounds) = self.bounds else {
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
            overlap,
        ) {
            Some(TrimAction::SeekTo(target)) => {
                info!(
                    "Skipping leading silence: {} ms → {} ms",
                    status.position_ms, target
                );
                self.leading_done = true;
                self.jump(state, &item.id, "leading", move |state| {
                    seek_internal(state, target, Some(true))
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
        if let Some(cancel) = self.cancel.take() {
            cancel.store(true, Ordering::Relaxed);
        }
        *self = Self {
            track,
            loops_seen: self.loops_seen,
            jumping: Arc::clone(&self.jumping),
            ..Self::default()
        };
    }

    fn collect_detection(&mut self) {
        let Some(slot) = &self.detection else {
            return;
        };
        let ready = slot.lock_safe().take();
        if let Some(result) = ready {
            self.bounds = result;
            // A track with no detectable sound (or an analysis error): skip nothing and do not
            // retry detection until the track changes.
            if self.bounds.is_none() {
                self.bounds = Some(SilenceBounds {
                    start_ms: 0,
                    end_ms: None,
                });
            }
            self.detection = None;
        }
    }

    fn start_detection(
        &mut self,
        state: &AppState,
        item: &domain::queue::QueueItem,
        duration_ms: Option<u64>,
        threshold_db: f64,
    ) {
        let slot: DetectionSlot = Arc::new(Mutex::new(None));
        self.detection = Some(slot.clone());
        let cancel = Arc::new(AtomicBool::new(false));
        self.cancel = Some(cancel.clone());

        let db = state.db.clone();
        let uri = item.uri.clone();
        let track_id = item.track_id;
        let expected = duration_ms.or(Some(item.duration_ms)).filter(|d| *d > 0);
        let waveform_cache = state.waveform_cache.clone();
        state.rt.spawn(async move {
            // Claimed first, so that the frontend's waveform request for the new track waits for
            // this decode instead of starting its own. Released (dropped) as soon as it is clear
            // the waveform is not needed from here.
            let path = tokio::fs::canonicalize(audio_engine::uri::local_path(&uri).as_path()).await;
            let waveform_job = path
                .ok()
                .map(domain::paths::strip_verbatim_prefix)
                .and_then(|path| waveform_cache.begin_job(&path).map(|job| (path, job)));
            let modified = match track_id {
                Some(id) => db
                    .get_track_by_id(id)
                    .await
                    .ok()
                    .flatten()
                    .map(|t| t.modified_time),
                None => None,
            };

            if let (Some(id), Some(mtime)) = (track_id, modified)
                && let Ok(Some(cached)) = db.get_silence_bounds(id, threshold_db, mtime).await
            {
                debug!("Silence bounds from the cache for track {}", id);
                *slot.lock_safe() = Some(Some(cached));
                return;
            }

            let detected = detect_bounds(
                &db,
                &waveform_cache,
                DetectTarget {
                    uri: &uri,
                    track_id,
                    threshold_db,
                    expected,
                },
                &cancel,
                waveform_job,
            )
            .await;
            if cancel.load(Ordering::Relaxed) {
                debug!("Silence detection cancelled (track changed): {}", uri);
                return;
            }
            let bounds = match detected {
                Ok(Ok(b)) => b,
                Ok(Err(e)) => {
                    warn!("Silence detection failed for {}: {}", uri, e);
                    None
                }
                Err(e) => {
                    warn!("Silence detection task interrupted: {}", e);
                    None
                }
            };

            if let (Some(id), Some(mtime), Some(b)) = (track_id, modified, bounds.as_ref())
                && let Err(e) = db.save_silence_bounds(id, threshold_db, mtime, b).await
            {
                warn!("Failed to save the silence bounds: {}", e);
            }
            *slot.lock_safe() = Some(bounds);
        });
    }
}

struct DetectTarget<'a> {
    uri: &'a str,
    track_id: Option<i64>,
    threshold_db: f64,
    expected: Option<u64>,
}

/// Detects the silence bounds; when `waveform_job` is held and the seekbar waveform of this file
/// is not cached, the same decode also builds and stores the waveform.
async fn detect_bounds(
    db: &Arc<storage::Database>,
    waveform_cache: &WaveformCacheState,
    target: DetectTarget<'_>,
    cancel: &Arc<AtomicBool>,
    waveform_job: Option<(PathBuf, WaveformJob)>,
) -> Result<Result<Option<SilenceBounds>, audio_engine::AnalysisError>, tokio::task::JoinError> {
    let DetectTarget {
        uri,
        track_id,
        threshold_db,
        expected,
    } = target;
    let shared = match waveform_job {
        Some((path, job)) => {
            let mtime = file_mtime_secs(&path).await;
            let cached = cached_waveform(
                db,
                waveform_cache,
                track_id,
                &path,
                mtime,
                DEFAULT_WAVEFORM_BUCKETS,
            )
            .await
            .is_some();
            (!cached).then_some((path, mtime, job))
        }
        None => None,
    };

    let uri_for_task = uri.to_string();
    let cancel_for_task = cancel.clone();
    let Some((path, mtime, job)) = shared else {
        return tokio::task::spawn_blocking(move || {
            audio_engine::detect_silence_bounds(
                &uri_for_task,
                threshold_db,
                expected,
                Some(&cancel_for_task),
            )
        })
        .await;
    };

    debug!(
        "One decode for the waveform and the silence bounds: {}",
        uri
    );
    let combined = tokio::task::spawn_blocking(move || {
        audio_engine::analyze_waveform_and_silence(
            &uri_for_task,
            DEFAULT_WAVEFORM_BUCKETS,
            track_id,
            threshold_db,
            expected,
            Some(&cancel_for_task),
        )
    })
    .await?;
    let silence = match combined {
        Ok(result) => {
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
            result.silence
        }
        Err(e) => Err(e),
    };
    drop(job);
    Ok(silence)
}

fn is_stream(uri: &str) -> bool {
    uri.starts_with("http://")
        || uri.starts_with("https://")
        || uri.starts_with("auralune-provider://")
}

#[cfg(test)]
#[path = "silence_trim_test.rs"]
mod tests;
