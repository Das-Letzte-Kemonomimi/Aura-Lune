//! Analyses the sound of library tracks in the background, for song radio, Autoplay and
//! described playlists.
//!
//! It must never be felt: one thread at the lowest CPU priority, one track at a time with a
//! pause in between. The model is loaded when there is something to do and freed afterwards.

use super::idle_worker::IdleWorker;
use audio_engine::AnalysisError;
use audio_engine::sound_models::{SOUND_MODEL_ID, installed_model};
use audio_engine::sync::LockExt;
use domain::similarity::{SOUND_CLIP_MS, average, sound_clip_starts_ms};
use sound_embed::{AudioEncoder, EmbedError};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::{Database, PendingEmbedding, StorageError};
use tracing::{debug, info, warn};

/// Setting that pauses the analysis when `"false"`.
pub const SOUND_ANALYSIS_SETTING: &str = "sound_analysis_enabled";
/// Tracks loaded from the database at a time.
const BATCH: i64 = 20;
/// Tracks in a row the model may fail to run on before the model itself is taken to be broken.
const RUN_FAILURES_IN_A_ROW: usize = 3;
const PAUSE_BETWEEN_TRACKS: Duration = Duration::from_millis(250);

/// Why a track could not be analysed.
#[derive(Debug, thiserror::Error)]
pub enum ClipError {
    /// This file cannot be analysed; others can.
    #[error("{0}")]
    File(String),
    /// Not this time (a slow disk): it stays pending.
    #[error("{0}")]
    Later(String),
    /// The model failed on this track. It may be the track, or the model.
    #[error("{0}")]
    Run(String),
    /// The model does not work, so nothing can be analysed.
    #[error("{0}")]
    Model(String),
}

#[derive(Debug, thiserror::Error)]
pub enum PassError {
    #[error(transparent)]
    Storage(#[from] StorageError),
    #[error("{0}")]
    Model(String),
}

/// The background analyser: whether it may run, whether it is running, and why it stopped.
pub struct SoundAnalysis {
    worker: IdleWorker,
    /// Set when the model failed; cleared by [`SoundAnalysis::wake`].
    error: Mutex<Option<String>>,
}

impl SoundAnalysis {
    pub fn new(enabled: bool) -> Self {
        Self {
            worker: IdleWorker::new("sound-analysis", enabled),
            error: Mutex::new(None),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.worker.is_enabled()
    }

    pub fn is_running(&self) -> bool {
        self.worker.is_running()
    }

    pub fn error(&self) -> Option<String> {
        self.error.lock_safe().clone()
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.worker.set_enabled(enabled);
        if enabled {
            self.wake();
        }
    }

    /// Looks for work now, trying again even if the model failed before.
    pub fn wake(&self) {
        *self.error.lock_safe() = None;
        self.worker.wake();
    }

    /// Starts the worker thread. Later calls do nothing.
    pub fn start(self: &Arc<Self>, db: Arc<Database>, runtime: tokio::runtime::Handle) {
        let analysis = self.clone();
        self.worker.start(move || {
            if analysis.is_enabled() && analysis.error().is_none() {
                runtime.block_on(analysis.run_pass(&db));
            }
        });
    }

    /// Analyses what is pending with the installed model, if there is one.
    async fn run_pass(&self, db: &Database) {
        let Some(model) = installed_model(SOUND_MODEL_ID) else {
            return;
        };
        let model_file = Path::new(&model.file_path);
        let mut encoder: Option<AudioEncoder> = None;
        let result = analyse_pending(
            db,
            // Deleting the model in Settings ends the pass too.
            || self.is_enabled() && model_file.is_file(),
            PAUSE_BETWEEN_TRACKS,
            |track| {
                self.worker.set_running(true);
                let encoder = if let Some(loaded) = &encoder {
                    loaded
                } else {
                    info!("Analysing the sound of the library");
                    let loaded = AudioEncoder::load(model_file)
                        .map_err(|e| ClipError::Model(e.to_string()))?;
                    encoder.insert(loaded)
                };
                embed_track(encoder, track)
            },
        )
        .await;
        self.worker.set_running(false);
        if let Err(e) = result {
            warn!("Sound analysis stopped: {e}");
            *self.error.lock_safe() = Some(e.to_string());
        }
    }
}

/// Analyses every pending track with `embed` until none are left, `keep_going` says stop, or
/// the model fails. A file that is not there (an unmounted drive) is left for later.
pub async fn analyse_pending(
    db: &Database,
    keep_going: impl Fn() -> bool,
    pause: Duration,
    mut embed: impl FnMut(&PendingEmbedding) -> Result<Vec<f32>, ClipError>,
) -> Result<(), PassError> {
    let mut after_id = 0;
    // Tracks the model failed on since it last worked. They are only marked as unreadable once it
    // works again, so a broken model marks nothing.
    let mut doubtful: Vec<PendingEmbedding> = Vec::new();
    loop {
        let batch = db
            .pending_embeddings(SOUND_MODEL_ID, after_id, BATCH)
            .await?;
        if batch.is_empty() {
            return mark_unreadable(db, &mut doubtful).await;
        }
        for track in batch {
            if !keep_going() {
                return Ok(());
            }
            after_id = track.id;
            if !Path::new(&track.path).is_file() {
                continue;
            }
            let result = embed(&track);
            // This future runs on the worker's own thread, so sleeping blocks nothing else.
            std::thread::sleep(pause);
            keep_result(db, track, result, &mut doubtful).await?;
        }
    }
}

/// Saves what came out of one track. An error ends the pass.
async fn keep_result(
    db: &Database,
    track: PendingEmbedding,
    result: Result<Vec<f32>, ClipError>,
    doubtful: &mut Vec<PendingEmbedding>,
) -> Result<(), PassError> {
    match result {
        Ok(embedding) => {
            mark_unreadable(db, doubtful).await?;
            db.save_embedding(&track, SOUND_MODEL_ID, Some(&embedding))
                .await?;
        }
        Err(ClipError::File(reason)) => {
            debug!("Cannot analyse track {}: {reason}", track.id);
            db.save_embedding(&track, SOUND_MODEL_ID, None).await?;
        }
        Err(ClipError::Later(reason)) => {
            debug!("Will analyse track {} another time: {reason}", track.id);
        }
        Err(ClipError::Run(reason)) => {
            warn!("The sound model failed on track {}: {reason}", track.id);
            doubtful.push(track);
            if doubtful.len() == RUN_FAILURES_IN_A_ROW {
                return Err(PassError::Model(reason));
            }
        }
        Err(ClipError::Model(reason)) => return Err(PassError::Model(reason)),
    }
    Ok(())
}

/// Records that these tracks cannot be analysed, so that they are not tried again.
async fn mark_unreadable(
    db: &Database,
    tracks: &mut Vec<PendingEmbedding>,
) -> Result<(), PassError> {
    for track in tracks.drain(..) {
        db.save_embedding(&track, SOUND_MODEL_ID, None).await?;
    }
    Ok(())
}

/// The average embedding of one or two clips of the track.
fn embed_track(encoder: &AudioEncoder, track: &PendingEmbedding) -> Result<Vec<f32>, ClipError> {
    let mut parts = Vec::new();
    let mut problem = "the file has no audio".to_string();
    let mut timed_out = false;
    for start in sound_clip_starts_ms(u64::try_from(track.duration_ms).unwrap_or(0)) {
        match audio_engine::decode_sound_clip(&track.path, start, SOUND_CLIP_MS) {
            Ok(clip) => match encoder.embed(&clip) {
                Ok(embedding) => parts.push(embedding),
                Err(EmbedError::EmptyInput(reason)) => problem = reason.to_string(),
                Err(e @ EmbedError::Run(_)) => return Err(ClipError::Run(e.to_string())),
                Err(e) => return Err(ClipError::Model(e.to_string())),
            },
            Err(e) => {
                timed_out |= matches!(e, AnalysisError::Timeout(_));
                problem = e.to_string();
            }
        }
    }
    average(parts.iter().map(Vec::as_slice)).ok_or(if timed_out {
        ClipError::Later(problem)
    } else {
        ClipError::File(problem)
    })
}
