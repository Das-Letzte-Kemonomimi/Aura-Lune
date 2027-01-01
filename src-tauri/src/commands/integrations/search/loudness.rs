//! ReplayGain for cached YouTube downloads.
//!
//! YouTube streams carry no ReplayGain tags, and YouTube's own loudness value (`loudnessDb`) is no
//! longer served to guest clients. So each downloaded file is measured once with the same EBU R128
//! analysis the library uses (`audio_engine::analyze_track_replaygain`), and the result is stored
//! in the file's sidecar (`<id>.meta.json`). Later plays hand it to the engine, which applies it as
//! if the file were tagged. The first play of a new download stays at the untagged preamp: the
//! gain is not changed mid-track.

use super::cache_meta::update_sidecar;
use audio_engine::sync::LockExt;
use providers::ResolvedStream;
use providers::youtube::cache::sidecar_meta_path;
use providers::youtube::read_sidecar_meta;
use std::collections::HashSet;
use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// Wait before each analysis, so it never lands on the first seconds of the track being started
/// (or on the waveform decode that begins 3 s in). The decode itself takes about a second.
const ANALYSIS_START_DELAY: Duration = Duration::from_secs(4);

static QUEUE: OnceLock<Mutex<Sender<PathBuf>>> = OnceLock::new();
/// Whether ReplayGain is on. Mirrors the engine setting (`set_replaygain_config`), so the
/// stream resolver, which runs inside engine calls, never has to lock the engine to ask.
static ANALYSIS_ENABLED: AtomicBool = AtomicBool::new(true);

/// Turns new analyses on or off with ReplayGain; queued ones still finish.
pub fn set_analysis_enabled(enabled: bool) {
    ANALYSIS_ENABLED.store(enabled, Ordering::Relaxed);
}
static QUEUED: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

fn queued() -> &'static Mutex<HashSet<PathBuf>> {
    QUEUED.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Size and modification time of a file: enough to tell that the file at a path was replaced.
pub fn file_stamp(path: &Path) -> Option<(u64, std::time::SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

/// Directory and cache id of the sidecar that belongs to a cached audio file
/// (`<dir>/<id>.<ext>` → `<dir>/<id>.meta.json`).
pub fn sidecar_location(audio_path: &Path) -> Option<(PathBuf, String)> {
    let dir = audio_path.parent()?.to_path_buf();
    let id = audio_path.file_stem()?.to_str()?.to_string();
    Some((dir, id))
}

/// Track gain and peak for a resolved stream: carried by the stream itself, or measured earlier
/// and stored in the sidecar next to its cached file.
pub fn known_track_gain(stream: &ResolvedStream) -> Option<(f64, Option<f64>)> {
    if let Some(gain_db) = stream.replaygain_track_gain_db {
        return Some((gain_db, stream.replaygain_track_peak));
    }
    let (dir, id) = sidecar_location(Path::new(stream.local_path.as_deref()?))?;
    let sidecar = read_sidecar_meta(&dir, &id)?;
    Some((sidecar.track_gain_db?, sidecar.track_peak))
}

/// Queues a loudness analysis for a cached download that has no gain yet. Files are analysed
/// one at a time on a worker thread; a file already waiting is not queued twice.
pub fn schedule_analysis(stream: &ResolvedStream) {
    if !ANALYSIS_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let Some(local) = stream.local_path.as_deref() else {
        return;
    };
    if known_track_gain(stream).is_some() {
        return;
    }
    let path = PathBuf::from(local);
    if !path.is_file() || !queued().lock_safe().insert(path.clone()) {
        return;
    }
    let sender = QUEUE.get_or_init(|| Mutex::new(spawn_worker()));
    if sender.lock_safe().send(path.clone()).is_err() {
        queued().lock_safe().remove(&path);
    }
}

fn spawn_worker() -> Sender<PathBuf> {
    let (tx, rx) = mpsc::channel::<PathBuf>();
    let spawned = std::thread::Builder::new()
        .name("provider-loudness".to_string())
        .spawn(move || run_worker(rx, ANALYSIS_START_DELAY, analyze_and_store));
    if let Err(e) = spawned {
        tracing::warn!("Could not start the provider loudness worker: {e}");
    }
    tx
}

fn run_worker(jobs: Receiver<PathBuf>, delay: Duration, analyze: impl Fn(&Path)) {
    for path in jobs {
        std::thread::sleep(delay);
        // A decoder panic on a damaged file must not end the worker: it is never started again.
        if panic::catch_unwind(AssertUnwindSafe(|| analyze(&path))).is_err() {
            tracing::warn!(file = %path.display(), "Loudness analysis panicked");
        }
        queued().lock_safe().remove(&path);
    }
}

fn analyze_and_store(path: &Path) {
    let Some((dir, id)) = sidecar_location(path) else {
        return;
    };
    // The file may have been pruned from the cache while it waited.
    let Some(stamp) = file_stamp(path) else {
        return;
    };
    let started = std::time::Instant::now();
    let result = match audio_engine::analyze_track_replaygain(&path.to_string_lossy()) {
        Ok(result) => result,
        Err(e) => {
            tracing::info!(file = %path.display(), "Loudness analysis failed: {e}");
            return;
        }
    };
    // A new download of the same track (another quality) may have replaced the file while it was
    // measured: its sidecar must not get the old file's gain.
    if file_stamp(path) != Some(stamp) {
        tracing::info!(file = %path.display(), "Cached file changed during the loudness analysis; result dropped");
        return;
    }
    update_sidecar(&sidecar_meta_path(&dir, &id), |sidecar| {
        sidecar.track_gain_db = Some(result.track_gain_db);
        sidecar.track_peak = Some(result.track_peak);
    });
    tracing::info!(
        file = %path.display(),
        gain_db = result.track_gain_db,
        peak = result.track_peak,
        elapsed_ms = started.elapsed().as_millis() as u64,
        "Measured loudness of a cached provider track"
    );
}

#[cfg(test)]
#[path = "loudness_test.rs"]
mod tests;
