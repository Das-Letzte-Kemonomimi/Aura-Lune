//! The decodes in progress and the waveforms kept in memory or in the database.

use super::*;

const WAVEFORM_MEMORY_CACHE_CAP: usize = 32;
/// Longest wait for a waveform decode started by someone else (the decode itself stops at 60 s).
const SHARED_JOB_WAIT: Duration = Duration::from_secs(75);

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
    pub(super) async fn claim_decode<T>(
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
pub(super) enum DecodeClaim<T> {
    /// Decode it, holding the job if there is one. It is `None` only when yet another decode
    /// started after the one waited for; decoding anyway is still correct.
    Decode(Option<WaveformJob>),
    /// Another decode has cached it in the meantime.
    Cached(T),
}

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

#[derive(Clone)]
struct MemoryWaveformEntry {
    path: PathBuf,
    mtime: i64,
    sample_count: usize,
    data: TrackWaveformData,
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
