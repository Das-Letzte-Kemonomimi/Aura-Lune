//! Seekbar waveforms: the `get_track_waveform` command, its caches, and the decode it shares with
//! silence detection.
//!
//! A waveform is looked up in the database (`track_waveform_profiles`), then in a small in-memory
//! cache (for files that are not in the library), and only then decoded. Every decode registers a
//! [`WaveformJob`] for its file, so a second request for the same file waits for the first one
//! instead of decoding again. The silence trimmer registers one too when it decodes a new track for
//! both the waveform and the silence bounds ([`audio_engine::analyze_waveform_and_silence`]).

use super::error::CommandError;
use crate::AppState;
use audio_engine::{extract_track_waveform_spectrum, WAVEFORM_ANALYZER_VERSION};
use domain::analysis::TrackWaveformData;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::Database;
use tauri::State;
use tokio::sync::watch;

/// Shared per-`AppState` tracker for in-flight waveform decodes and non-library memory cache.
#[derive(Default)]
pub struct WaveformCacheState {
    jobs: Mutex<HashMap<PathBuf, watch::Receiver<()>>>,
    memory: Mutex<VecDeque<MemoryWaveformEntry>>,
}

fn lock_safe<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl WaveformCacheState {
    /// Registers a waveform decode for `path`, or `None` if one is already running.
    pub(crate) fn begin_job(self: &Arc<Self>, path: &Path) -> Option<WaveformJob> {
        let mut jobs = lock_safe(&self.jobs);
        if jobs.contains_key(path) {
            return None;
        }
        let (done, rx) = watch::channel(());
        jobs.insert(path.to_path_buf(), rx);
        Some(WaveformJob {
            cache: Arc::clone(self),
            path: path.to_path_buf(),
            done,
        })
    }

    /// Waits (up to [`SHARED_JOB_WAIT`]) for a running decode of `path`. Returns whether there was one.
    pub(crate) async fn wait_for_job(&self, path: &Path) -> bool {
        let rx = lock_safe(&self.jobs).get(path).cloned();
        let Some(mut rx) = rx else {
            return false;
        };
        // Resolves with `Err` once the job's sender is dropped; nothing is ever sent.
        let _ = tokio::time::timeout(SHARED_JOB_WAIT, rx.changed()).await;
        true
    }

    pub(crate) fn read_memory(
        &self,
        path: &Path,
        mtime: i64,
        sample_count: usize,
    ) -> Option<TrackWaveformData> {
        let guard = lock_safe(&self.memory);
        guard
            .iter()
            .find(|e| e.path == path && e.mtime == mtime && e.sample_count == sample_count)
            .map(|e| e.data.clone())
    }

    pub(crate) fn write_memory(
        &self,
        path: PathBuf,
        mtime: i64,
        sample_count: usize,
        data: TrackWaveformData,
    ) {
        let mut guard = lock_safe(&self.memory);
        guard.retain(|e| !(e.path == path && e.sample_count == sample_count));
        if guard.len() >= WAVEFORM_MEMORY_CACHE_CAP {
            guard.pop_front();
        }
        guard.push_back(MemoryWaveformEntry {
            path,
            mtime,
            sample_count,
            data,
        });
    }
}

/// Bucket count the player's seekbar requests (`WAVEFORM_BUCKETS` in
/// `src/hooks/useCurrentTrackInfo.ts`). The silence trimmer's shared decode builds this size.
pub(crate) const DEFAULT_WAVEFORM_BUCKETS: usize = 480;
const MIN_WAVEFORM_BUCKETS: usize = 32;
const MAX_WAVEFORM_BUCKETS: usize = 512;
const WAVEFORM_MEMORY_CACHE_CAP: usize = 32;
/// Longest wait for a waveform decode started by someone else (the decode itself stops at 60 s).
const SHARED_JOB_WAIT: Duration = Duration::from_secs(75);
/// A provider track's waveform is a full decode of its cached download. Started together with the
/// track, it competes with the first seconds of playback (and with the next track's pre-warm), so
/// it waits until the playing track has reached this position.
const PROVIDER_WAVEFORM_START_GRACE_MS: u64 = 3_000;
/// Upper bound for that wait (a paused or stalled track must not hold the waveform back).
const PROVIDER_WAVEFORM_MAX_WAIT: Duration = Duration::from_secs(5);
/// How often the wait re-reads the playback position.
const PROVIDER_WAVEFORM_POLL: Duration = Duration::from_millis(250);

/// How much longer a provider waveform decode for `uri` should wait, given the playing track's
/// URI and position: `None` when it may start now (another track is playing, nothing is playing,
/// or this track is past the grace period).
pub fn provider_waveform_wait_ms(
    playing_uri: Option<&str>,
    position_ms: u64,
    uri: &str,
) -> Option<u64> {
    if playing_uri != Some(uri) || position_ms >= PROVIDER_WAVEFORM_START_GRACE_MS {
        return None;
    }
    Some(PROVIDER_WAVEFORM_START_GRACE_MS - position_ms)
}

/// Waits (at most [`PROVIDER_WAVEFORM_MAX_WAIT`]) until the provider track `uri`, if it is the one
/// playing, has played past the start grace period.
async fn wait_for_provider_track_start(state: &AppState, uri: &str) {
    let deadline = tokio::time::Instant::now() + PROVIDER_WAVEFORM_MAX_WAIT;
    loop {
        let status = state.last_status.read().ok().and_then(|s| s.clone());
        let wait_ms = status.and_then(|st| {
            let playing_uri = st.current_track.as_ref().map(|t| t.uri.as_str());
            provider_waveform_wait_ms(playing_uri, st.position_ms, uri)
        });
        let Some(wait_ms) = wait_ms else {
            return;
        };
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return;
        }
        let step = Duration::from_millis(wait_ms)
            .min(PROVIDER_WAVEFORM_POLL)
            .min(deadline - now);
        tokio::time::sleep(step).await;
    }
}
/// Container/audio extensions accepted when decoding cached remote provider streams (e.g. yt-dlp `.webm`).
pub(crate) const WAVEFORM_PROVIDER_EXTENSIONS: &[&str] = &[
    "flac", "mp3", "ogg", "opus", "wav", "m4a", "aac", "alac", "aiff", "aif", "wv", "ape", "webm",
    "weba", "mka", "mp4",
];

pub(crate) fn allowed_waveform_extensions(is_provider_uri: bool) -> &'static [&'static str] {
    if is_provider_uri {
        WAVEFORM_PROVIDER_EXTENSIONS
    } else {
        super::paths::AUDIO_EXTENSIONS
    }
}

/// Computes (or returns from cache) the real FFT spectral waveform profile for an audio track.
#[tauri::command]
pub async fn get_track_waveform(
    path: String,
    track_id: Option<i64>,
    sample_count: Option<usize>,
    force_recompute: Option<bool>,
    state: State<'_, AppState>,
) -> Result<TrackWaveformData, CommandError> {
    let is_provider_uri = path.starts_with("auralune-provider://");
    let target_local_path = if is_provider_uri {
        crate::commands::integrations::search::cache_meta::resolve_provider_audio_path(
            &state, &path,
        )
        .await?
    } else {
        PathBuf::from(&path)
    };
    let resolved = super::paths::ensure_readable_async(
        target_local_path,
        allowed_waveform_extensions(is_provider_uri),
    )
    .await?;
    let resolved_str = resolved.to_string_lossy().into_owned();
    let count = sample_count
        .unwrap_or(DEFAULT_WAVEFORM_BUCKETS)
        .clamp(MIN_WAVEFORM_BUCKETS, MAX_WAVEFORM_BUCKETS);
    let recompute = force_recompute.unwrap_or(false);
    let mtime = file_mtime_secs(&resolved).await;

    let effective_track_id = if is_provider_uri {
        None
    } else {
        match track_id {
            Some(id) => Some(id),
            None => state
                .db
                .find_track_by_path_or_uri(&resolved_str)
                .await
                .ok()
                .flatten()
                .map(|t| t.id),
        }
    };

    if !recompute {
        if let Some(hit) = cached_waveform(
            &state.db,
            &state.waveform_cache,
            effective_track_id,
            &resolved,
            mtime,
            count,
        )
        .await
        {
            return Ok(hit);
        }
        if is_provider_uri {
            let resolved_for_sidecar = resolved.clone();
            if let Ok(Some(sidecar)) = tokio::task::spawn_blocking(move || {
                crate::commands::integrations::search::cache_meta::read_provider_waveform_sidecar(
                    &resolved_for_sidecar,
                    count,
                )
            })
            .await
            {
                state
                    .waveform_cache
                    .write_memory(resolved, mtime, count, sidecar.clone());
                return Ok(sidecar);
            }
        }
        // The same file may be decoding already (the silence trimmer's shared decode on a
        // track change, or a concurrent request): wait for it rather than decode twice.
        if state.waveform_cache.wait_for_job(&resolved).await {
            if let Some(mut mem) = state.waveform_cache.read_memory(&resolved, mtime, count) {
                mem.track_id = effective_track_id;
                return Ok(mem);
            }
        }
    }

    if is_provider_uri {
        wait_for_provider_track_start(&state, &path).await;
    }
    // `None` only when another decode started in the meantime; decoding anyway is still correct.
    let job = state.waveform_cache.begin_job(&resolved);
    let path_for_decode = resolved_str.clone();
    let data = tokio::task::spawn_blocking(move || {
        extract_track_waveform_spectrum(&path_for_decode, count, effective_track_id)
    })
    .await
    .map_err(|e| CommandError::from(e).context("Waveform analysis thread error"))?
    .map_err(|e| CommandError::from(e).context("Waveform analysis error"))?;

    if is_provider_uri {
        let resolved_for_sidecar = resolved.clone();
        let data_for_sidecar = data.clone();
        let _ = tokio::task::spawn_blocking(move || {
            crate::commands::integrations::search::cache_meta::write_provider_waveform_sidecar(
                &resolved_for_sidecar,
                &data_for_sidecar,
            );
        })
        .await;
    }
    store_waveform(
        &state.db,
        &state.waveform_cache,
        effective_track_id,
        resolved,
        mtime,
        count,
        &data,
    )
    .await;
    drop(job);
    Ok(data)
}

/// File modification time in whole seconds since the Unix epoch (0 when unknown): the cache key
/// of stored waveforms.
pub(crate) async fn file_mtime_secs(path: &Path) -> i64 {
    tokio::fs::metadata(path)
        .await
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// A stored waveform of `count` buckets for this file version, from the database (by track) or
/// the in-memory cache (by path).
pub(crate) async fn cached_waveform(
    db: &Database,
    cache: &WaveformCacheState,
    track_id: Option<i64>,
    path: &Path,
    mtime: i64,
    count: usize,
) -> Option<TrackWaveformData> {
    if let Some(id) = track_id {
        if let Ok(Some(cached)) = db
            .get_track_waveform_profile(id, count as i64, WAVEFORM_ANALYZER_VERSION, mtime)
            .await
        {
            if let (Ok(peaks), Ok(bands)) = (
                serde_json::from_str::<Vec<f32>>(&cached.peaks_json),
                serde_json::from_str::<Vec<[f32; 3]>>(&cached.bands_json),
            ) {
                if peaks.len() == count && bands.len() == count {
                    return Some(TrackWaveformData {
                        track_id: Some(id),
                        sample_count: count,
                        peaks,
                        bands,
                        analyzer_version: cached.analyzer_version,
                    });
                }
            }
        }
    }
    let mut mem = cache.read_memory(path, mtime, count)?;
    mem.track_id = track_id;
    Some(mem)
}

/// Saves a computed waveform to the database (library tracks) and the in-memory cache.
pub(crate) async fn store_waveform(
    db: &Database,
    cache: &WaveformCacheState,
    track_id: Option<i64>,
    path: PathBuf,
    mtime: i64,
    count: usize,
    data: &TrackWaveformData,
) {
    if let Some(id) = track_id {
        if let (Ok(peaks_json), Ok(bands_json)) = (
            serde_json::to_string(&data.peaks),
            serde_json::to_string(&data.bands),
        ) {
            let _ = db
                .save_track_waveform_profile(
                    id,
                    count as i64,
                    &peaks_json,
                    &bands_json,
                    &data.analyzer_version,
                    mtime,
                )
                .await;
        }
    }
    cache.write_memory(path, mtime, count, data.clone());
}

// ---------------------------------------------------------------------------
// In-flight decodes
// ---------------------------------------------------------------------------

/// A waveform decode in progress for one (canonical) file path. Dropping it wakes every waiter,
/// whether the decode succeeded, failed or was cancelled.
pub(crate) struct WaveformJob {
    cache: Arc<WaveformCacheState>,
    path: PathBuf,
    done: watch::Sender<()>,
}

impl Drop for WaveformJob {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.cache.jobs.lock() {
            if jobs
                .get(&self.path)
                .is_some_and(|rx| rx.same_channel(&self.done.subscribe()))
            {
                jobs.remove(&self.path);
            }
        }
        // Dropping `done` right after this closes the channel: waiters' `changed()` returns.
    }
}

// ---------------------------------------------------------------------------
// In-memory cache (files that are not library tracks have no database row)
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct MemoryWaveformEntry {
    path: PathBuf,
    mtime: i64,
    sample_count: usize,
    data: TrackWaveformData,
}

#[cfg(test)]
#[path = "waveform_test.rs"]
mod tests;
