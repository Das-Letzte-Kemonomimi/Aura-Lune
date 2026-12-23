//! Finds the tempo and key of library tracks in the background, for the statistics, Autoplay and
//! smart playlists. Like the sound analysis it must never be felt: one track at a time at the
//! lowest CPU priority, with a pause in between.

use super::idle_worker::IdleWorker;
use audio_engine::{AnalysisError, MeasuredKeyBpm, measure_track_key_bpm};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use storage::{Database, StorageError};
use tracing::{debug, warn};

/// Setting that pauses the analysis when `"false"`.
pub const TEMPO_ANALYSIS_SETTING: &str = "tempo_analysis_enabled";
const PAUSE_BETWEEN_TRACKS: Duration = Duration::from_millis(250);

/// The background tempo and key analyser.
pub struct TempoAnalysis {
    worker: IdleWorker,
}

impl TempoAnalysis {
    pub fn new(enabled: bool) -> Self {
        Self {
            worker: IdleWorker::new("tempo-analysis", enabled),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.worker.is_enabled()
    }

    pub fn is_running(&self) -> bool {
        self.worker.is_running()
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.worker.set_enabled(enabled);
        if enabled {
            self.worker.wake();
        }
    }

    /// Starts the worker thread. Later calls do nothing.
    pub fn start(self: &Arc<Self>, db: Arc<Database>, runtime: tokio::runtime::Handle) {
        let analysis = self.clone();
        self.worker.start(move || {
            let result = runtime.block_on(analyse_tempo_keys(
                &db,
                || analysis.is_enabled(),
                PAUSE_BETWEEN_TRACKS,
                |path| {
                    analysis.worker.set_running(true);
                    measure_track_key_bpm(path)
                },
            ));
            analysis.worker.set_running(false);
            if let Err(e) = result {
                warn!("Tempo and key analysis stopped: {e}");
            }
        });
    }
}

/// Runs `measure` on every track with an unknown tempo or key, most played first, until none are
/// left or `keep_going` says stop. A file that is not there (an unmounted drive) or takes too long
/// is left for later; one without a clear tempo or key is not tried again until it changes.
pub async fn analyse_tempo_keys(
    db: &Database,
    keep_going: impl Fn() -> bool,
    pause: Duration,
    mut measure: impl FnMut(&str) -> Result<MeasuredKeyBpm, AnalysisError>,
) -> Result<(), StorageError> {
    if !keep_going() {
        return Ok(());
    }
    for track in db.pending_tempo_keys().await? {
        if !keep_going() {
            return Ok(());
        }
        if !Path::new(&track.path).is_file() {
            continue;
        }
        let result = measure(&track.path);
        // This future runs on the worker's own thread, so sleeping blocks nothing else.
        std::thread::sleep(pause);
        let found = match result {
            Ok(found) => found,
            Err(e @ (AnalysisError::Timeout(_) | AnalysisError::FileNotFound(_))) => {
                debug!(
                    "Will find the tempo of track {} another time: {e}",
                    track.id
                );
                continue;
            }
            Err(e) => {
                debug!("Cannot find the tempo of track {}: {e}", track.id);
                MeasuredKeyBpm::default()
            }
        };
        db.save_tempo_key(&track, found.bpm, found.key_name.as_deref())
            .await?;
    }
    Ok(())
}
