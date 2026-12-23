//! Waveforms: the `get_track_waveform` (seekbar overview) and `get_track_waveform_detail` (full
//! resolution) commands, their caches, and the decode they share with silence detection.
//!
//! An overview is looked up in the database (`track_waveform_profiles`), then in a small in-memory
//! cache (for files that are not in the library), and only then decoded. Every decode registers a
//! [`WaveformJob`] for its file, so a second request for the same file waits for the first one
//! instead of decoding again. The silence trimmer registers one too when it decodes a new track for
//! both the waveform and the silence bounds ([`audio_engine::analyze_waveform_and_silence`]).
//!
//! Every decode yields the detail too, which is kept in memory only ([`super::waveform_detail`]).

use super::error::CommandError;
use super::waveform_detail::{WaveformDetailCache, encode_detail};
use crate::AppState;
use audio_engine::sync::{LockExt, RwLockExt};
use audio_engine::{
    WAVEFORM_ANALYZER_VERSION, WaveformDecode, WaveformDetail, extract_track_waveform_spectrum,
};
use domain::analysis::TrackWaveformData;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::Database;
use tauri::State;
use tauri::ipc::Response;
use tokio::sync::watch;

/// Shared per-`AppState` tracker for in-flight waveform decodes, the non-library memory cache and
/// the details.
#[derive(Default)]
pub struct WaveformCacheState {
    jobs: Mutex<HashMap<PathBuf, watch::Receiver<()>>>,
    memory: Mutex<VecDeque<MemoryWaveformEntry>>,
    details: Mutex<WaveformDetailCache>,
}

impl WaveformCacheState {
    /// Registers a waveform decode for `path`, or `None` if one is already running.
    pub(crate) fn begin_job(self: &Arc<Self>, path: &Path) -> Option<WaveformJob> {
        let mut jobs = self.jobs.lock_safe();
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
        let rx = self.jobs.lock_safe().get(path).cloned();
        let Some(mut rx) = rx else {
            return false;
        };
        // Resolves with `Err` once the job's sender is dropped; nothing is ever sent.
        let _ = tokio::time::timeout(SHARED_JOB_WAIT, rx.changed()).await;
        true
    }

    /// Claims the decode of `path` for the caller. When another one is running or has just ended,
    /// waits for it and returns what `cached` then finds.
    async fn claim_decode<T>(
        self: &Arc<Self>,
        path: &Path,
        cached: impl Fn(&Self) -> Option<T>,
    ) -> DecodeClaim<T> {
        let mut job = self.begin_job(path);
        if job.is_none() {
            self.wait_for_job(path).await;
            job = self.begin_job(path);
        }
        match cached(self) {
            Some(hit) => DecodeClaim::Cached(hit),
            None => DecodeClaim::Decode(job),
        }
    }

    pub(crate) fn read_detail(&self, path: &Path, mtime: i64) -> Option<Arc<WaveformDetail>> {
        self.details.lock_safe().get(path, mtime)
    }

    pub(crate) fn write_detail(&self, path: PathBuf, mtime: i64, detail: Arc<WaveformDetail>) {
        self.details.lock_safe().insert(path, mtime, detail);
    }

    pub(crate) fn read_memory(
        &self,
        path: &Path,
        mtime: i64,
        sample_count: usize,
    ) -> Option<TrackWaveformData> {
        let guard = self.memory.lock_safe();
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
        let mut guard = self.memory.lock_safe();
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

/// What to do about a file whose waveform is not cached.
enum DecodeClaim<T> {
    /// Decode it, holding the job if there is one. It is `None` only when yet another decode
    /// started after the one waited for; decoding anyway is still correct.
    Decode(Option<WaveformJob>),
    /// Another decode has cached it in the meantime.
    Cached(T),
}

/// Bucket count the player's seekbar requests (`WAVEFORM_BUCKETS` in
/// `src/hooks/useCurrentTrackInfo.ts`). The silence trimmer's shared decode builds this size.
pub(crate) const DEFAULT_WAVEFORM_BUCKETS: usize = 960;
const MIN_WAVEFORM_BUCKETS: usize = 32;
const MAX_WAVEFORM_BUCKETS: usize = 1024;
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
        let status = state.last_status.read_safe().clone();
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

/// A file the UI asked the waveform of, after the path checks.
#[derive(Debug)]
struct WaveformSource {
    path: PathBuf,
    /// Version of the file, see [`file_mtime_secs`].
    mtime: i64,
    /// The library track, if it is one.
    track_id: Option<i64>,
    /// The file is the cached download of a streaming provider's track.
    is_provider: bool,
}

impl WaveformSource {
    /// Resolves the path or `auralune-provider://` URI sent by the UI.
    async fn resolve(
        state: &AppState,
        path: &str,
        track_id: Option<i64>,
    ) -> Result<Self, CommandError> {
        if !path.starts_with("auralune-provider://") {
            return Self::open_local(&state.db, path, track_id).await;
        }
        let cached_audio =
            crate::commands::integrations::search::cache_meta::resolve_provider_audio_path(
                state, path,
            )
            .await?;
        let path =
            super::paths::ensure_readable_async(cached_audio, allowed_waveform_extensions(true))
                .await?;
        Ok(Self {
            mtime: file_mtime_secs(&path).await,
            path,
            track_id: None,
            is_provider: true,
        })
    }

    async fn open_local(
        db: &Database,
        path: &str,
        track_id: Option<i64>,
    ) -> Result<Self, CommandError> {
        let path =
            super::paths::ensure_readable_async(path, allowed_waveform_extensions(false)).await?;
        let track_id = match track_id {
            Some(id) => Some(id),
            None => db
                .find_track_by_path_or_uri(&path.to_string_lossy())
                .await
                .ok()
                .flatten()
                .map(|t| t.id),
        };
        Ok(Self {
            mtime: file_mtime_secs(&path).await,
            path,
            track_id,
            is_provider: false,
        })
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
    let source = WaveformSource::resolve(&state, &path, track_id).await?;
    let count = sample_count
        .unwrap_or(DEFAULT_WAVEFORM_BUCKETS)
        .clamp(MIN_WAVEFORM_BUCKETS, MAX_WAVEFORM_BUCKETS);
    let recompute = force_recompute.unwrap_or(false);
    let cache = &state.waveform_cache;
    let in_memory = |cache: &WaveformCacheState| {
        let mut mem = cache.read_memory(&source.path, source.mtime, count)?;
        mem.track_id = source.track_id;
        Some(mem)
    };

    if !recompute {
        if let Some(hit) = cached_waveform(
            &state.db,
            cache,
            source.track_id,
            &source.path,
            source.mtime,
            count,
        )
        .await
        {
            return Ok(hit);
        }
        if source.is_provider {
            let resolved_for_sidecar = source.path.clone();
            if let Ok(Some(sidecar)) = tokio::task::spawn_blocking(move || {
                crate::commands::integrations::search::cache_meta::read_provider_waveform_sidecar(
                    &resolved_for_sidecar,
                    count,
                )
            })
            .await
            {
                cache.write_memory(source.path, source.mtime, count, sidecar.clone());
                return Ok(sidecar);
            }
        }
        // The same file may be decoding already (the silence trimmer's shared decode on a
        // track change, or a concurrent request): wait for it rather than decode twice.
        if cache.wait_for_job(&source.path).await
            && let Some(hit) = in_memory(cache)
        {
            return Ok(hit);
        }
    }

    if source.is_provider {
        wait_for_provider_track_start(&state, &path).await;
    }
    let job = if recompute {
        cache.begin_job(&source.path)
    } else {
        match cache.claim_decode(&source.path, in_memory).await {
            DecodeClaim::Decode(job) => job,
            DecodeClaim::Cached(hit) => return Ok(hit),
        }
    };
    let (overview, _) = decode_waveform(cache, &source, count).await?;
    let data = overview?;
    save_overview(&state.db, cache, &source, count, &data).await;
    drop(job);
    Ok(data)
}

/// The waveform of an audio track at full resolution, about 43 frames per second, as raw bytes: see
/// [`encode_detail`] for the layout. A file that could only be decoded in part has fewer frames.
#[tauri::command]
pub async fn get_track_waveform_detail(
    path: String,
    track_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Response, CommandError> {
    let source = WaveformSource::resolve(&state, &path, track_id).await?;
    let cache = &state.waveform_cache;
    let in_memory = |cache: &WaveformCacheState| cache.read_detail(&source.path, source.mtime);

    if let Some(hit) = in_memory(cache) {
        return Ok(Response::new(encode_detail(&hit)));
    }
    if cache.wait_for_job(&source.path).await
        && let Some(hit) = in_memory(cache)
    {
        return Ok(Response::new(encode_detail(&hit)));
    }
    if source.is_provider {
        wait_for_provider_track_start(&state, &path).await;
    }
    let job = match cache.claim_decode(&source.path, in_memory).await {
        DecodeClaim::Decode(job) => job,
        DecodeClaim::Cached(hit) => return Ok(Response::new(encode_detail(&hit))),
    };
    let detail = decode_detail(&state.db, cache, &source).await?;
    drop(job);
    Ok(Response::new(encode_detail(&detail)))
}

/// Decodes `source` for its detail. The overview comes with it, so it is saved unless it is known
/// already: a `get_track_waveform` waiting for this decode must find it.
async fn decode_detail(
    db: &Database,
    cache: &WaveformCacheState,
    source: &WaveformSource,
) -> Result<Arc<WaveformDetail>, CommandError> {
    let count = DEFAULT_WAVEFORM_BUCKETS;
    let (overview, detail) = decode_waveform(cache, source, count).await?;
    if let Ok(data) = overview
        && cached_waveform(
            db,
            cache,
            source.track_id,
            &source.path,
            source.mtime,
            count,
        )
        .await
        .is_none()
    {
        save_overview(db, cache, source, count, &data).await;
    }
    Ok(detail)
}

/// Decodes the whole file and caches its detail. The overview (`count` buckets) is an error of its
/// own when only the detail could be built, see [`WaveformDecode`].
async fn decode_waveform(
    cache: &WaveformCacheState,
    source: &WaveformSource,
    count: usize,
) -> Result<(Result<TrackWaveformData, CommandError>, Arc<WaveformDetail>), CommandError> {
    let path = source.path.to_string_lossy().into_owned();
    let track_id = source.track_id;
    let WaveformDecode { waveform, detail } = tokio::task::spawn_blocking(move || {
        extract_track_waveform_spectrum(&path, count, track_id)
    })
    .await
    .map_err(|e| CommandError::from(e).context("Waveform analysis thread error"))?
    .map_err(|e| CommandError::from(e).context("Waveform analysis error"))?;
    let detail = Arc::new(detail);
    cache.write_detail(source.path.clone(), source.mtime, Arc::clone(&detail));
    let waveform = waveform.map_err(|e| CommandError::from(e).context("Waveform analysis error"));
    Ok((waveform, detail))
}

/// Saves a decoded overview: [`store_waveform`], and next to the audio file for provider tracks.
async fn save_overview(
    db: &Database,
    cache: &WaveformCacheState,
    source: &WaveformSource,
    count: usize,
    data: &TrackWaveformData,
) {
    if source.is_provider && !data.partial {
        let resolved_for_sidecar = source.path.clone();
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
        db,
        cache,
        source.track_id,
        source.path.clone(),
        source.mtime,
        count,
        data,
    )
    .await;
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
    if let Some(id) = track_id
        && let Ok(Some(cached)) = db
            .get_track_waveform_profile(id, count as i64, WAVEFORM_ANALYZER_VERSION, mtime)
            .await
        && let (Ok(peaks), Ok(bands)) = (
            serde_json::from_str::<Vec<f32>>(&cached.peaks_json),
            serde_json::from_str::<Vec<[f32; 3]>>(&cached.bands_json),
        )
        && peaks.len() == count
        && bands.len() == count
    {
        return Some(TrackWaveformData {
            track_id: Some(id),
            sample_count: count,
            peaks,
            bands,
            analyzer_version: cached.analyzer_version,
            partial: false,
        });
    }
    let mut mem = cache.read_memory(path, mtime, count)?;
    mem.track_id = track_id;
    Some(mem)
}

/// Saves a computed waveform to the database (library tracks) and the in-memory cache. A partial
/// one stays in memory only, so the next run of the app tries the file again.
pub(crate) async fn store_waveform(
    db: &Database,
    cache: &WaveformCacheState,
    track_id: Option<i64>,
    path: PathBuf,
    mtime: i64,
    count: usize,
    data: &TrackWaveformData,
) {
    if let Some(id) = track_id
        && !data.partial
        && let (Ok(peaks_json), Ok(bands_json)) = (
            serde_json::to_string(&data.peaks),
            serde_json::to_string(&data.bands),
        )
    {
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
        {
            let mut jobs = self.cache.jobs.lock_safe();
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
