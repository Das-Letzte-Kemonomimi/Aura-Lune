//! Stem separation (instrumental and vocal tracks).
//!
//! ARCHITECTURE RULE:
//! Separation is an asynchronous job that runs in the background, off the audio thread.
//! The output tracks (WAV/FLAC) are written to the cache directory `~/.cache/auralune/stems/<hash>/`.
//! The source track file is NEVER modified.
//!
//! Memory: a 6-minute 44.1 kHz stereo track is ~127 MB per stereo signal, so every buffer is
//! freed as soon as it has been written. The HPSS split reuses the decoded input as "other",
//! each stem file is written and dropped in turn, and filter chains run in place on one buffer.

mod filters;
mod project;

use crate::analysis::decode_stereo_for_stems;
use crate::error::AudioEngineError;
use crate::hpss::{Stereo, separate_stereo_hpss};
use crate::model_manager::{
    BUILT_IN_STEM_ENGINE_ID, cached_file_sha256, get_stem_projects_cache_dir, get_stems_cache_dir,
};
use crate::wav::{sync_file, write_wav_file_stereo_unsynced};
pub use crate::wav::{write_wav_file, write_wav_file_stereo};
use Stage::{Hpf, Lpf};
use domain::analysis::StemSeparationData;
use domain::{StemChannel, StemQualityTier, default_stem_color, default_stem_label};
use std::f64::consts::PI;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tracing::{debug, info};

use filters::{Filters, Stage};

pub type ProgressCallback = Box<dyn FnMut(f32, &str) + Send>;

/// Separation reads only the beginning of a track, because every buffer of a longer one would
/// have to fit in memory.
pub const STEM_LIMIT_MS: u64 = 360_000;

/// Tagged and decoded lengths differ a little, and a tail this short is not worth a warning.
const STEM_LIMIT_TOLERANCE_MS: u64 = 1_000;

/// Where the stems of a track stop, or `None` when they cover all of it.
///
/// A track of unknown length (0) is judged by one of its finished stems, if there is one.
/// Blocking: may read the header of `stem_file`.
pub fn stem_limit_ms(track_duration_ms: i64, stem_file: Option<&Path>) -> Option<u64> {
    let is_cut = match u64::try_from(track_duration_ms) {
        Ok(ms) if ms > 0 => ms > STEM_LIMIT_MS + STEM_LIMIT_TOLERANCE_MS,
        _ => stem_file
            .and_then(stem_file_duration_ms)
            .is_some_and(|ms| ms >= STEM_LIMIT_MS),
    };
    is_cut.then_some(STEM_LIMIT_MS)
}

/// Where stems start when the track is at `position`: from the beginning once it is past their end,
/// because a seek beyond the stem files would end playback at once.
pub fn stem_start_position(position: Duration) -> Duration {
    if position >= Duration::from_millis(STEM_LIMIT_MS) {
        return Duration::ZERO;
    }
    position
}

/// The length of a WAV file with the 44-byte header our own writer makes.
fn stem_file_duration_ms(path: &Path) -> Option<u64> {
    let mut header = [0u8; 44];
    fs::File::open(path).ok()?.read_exact(&mut header).ok()?;
    let field = |at: usize| header[at..].first_chunk().map(|b| u32::from_le_bytes(*b));
    let byte_rate = u64::from(field(28)?);
    let data_len = u64::from(field(40)?);
    (data_len * 1000).checked_div(byte_rate)
}

pub struct StemSeparator;

impl StemSeparator {
    /// Splits a track into 4 stems: vocals, drums, bass, other.
    ///
    /// If separated files already exist in the cache for this file hash,
    /// the existing metadata is returned right away (no overhead).
    pub fn separate_track(
        input_path: impl AsRef<Path>,
        track_id: i64,
        mut progress_cb: Option<ProgressCallback>,
    ) -> Result<StemSeparationData, AudioEngineError> {
        let input_path = existing_file(input_path.as_ref())?;
        let mut report = |share: f32, stage: &str| {
            if let Some(progress) = &mut progress_cb {
                progress(share, stage);
            }
        };
        let file_hash = cached_file_sha256(input_path)?;
        let stems_dir = get_stems_cache_dir().join(&file_hash);
        let [vocals, drums, bass, other] =
            ["vocals", "drums", "bass", "other"].map(|stem| stems_dir.join(format!("{stem}.wav")));
        let text = |path: &Path| path.to_string_lossy().to_string();
        let result = StemSeparationData {
            track_id,
            file_hash,
            model_name: BUILT_IN_STEM_ENGINE_ID.to_string(),
            stems_dir: text(&stems_dir),
            vocals_path: text(&vocals),
            drums_path: text(&drums),
            bass_path: text(&bass),
            other_path: text(&other),
            piano_path: None,
            guitar_path: None,
        };

        // 1. Check whether the stems were generated before (cache hit)
        if [&vocals, &drums, &bass, &other]
            .iter()
            .all(|path| path.exists())
        {
            debug!(
                "Stems for hash {} found in the cache: {}",
                result.file_hash,
                stems_dir.display()
            );
            return Ok(result);
        }

        // 2. Decode up to `STEM_LIMIT_MS` of input in full 44.1 kHz stereo
        report(0.10, "Decoding the source track (stereo 44.1 kHz)...");
        let (left, right, sample_rate) = decode_input(input_path)?;
        report(0.30, "Spectral HPSS and stereo panorama separation...");

        // 3. Spectral HPSS (harmonic-percussive source separation)
        // Extracts percussive transients across the full range plus vocal and bass harmonics
        let stems = separate_stereo_hpss(left, right, sample_rate, &mut report);

        report(
            0.88,
            "Writing lossless WAV tracks (stereo 44.1 kHz) to the cache...",
        );

        fs::create_dir_all(&stems_dir)?;
        for (path, stem) in [
            (&vocals, stems.vocals),
            (&drums, stems.drums),
            (&bass, stems.bass),
            (&other, stems.other),
        ] {
            write_wav_file_stereo(path, &stem.0, &stem.1, sample_rate)?;
        }

        report(1.00, "Stem separation finished.");

        info!(
            "Split track {} into 4 stems in {}",
            track_id,
            stems_dir.display()
        );

        Ok(result)
    }
}

fn existing_file(path: &Path) -> Result<&Path, AudioEngineError> {
    if path.exists() {
        return Ok(path);
    }
    Err(AudioEngineError::FileNotFound(path.display().to_string()))
}

/// Decodes up to [`STEM_LIMIT_MS`] of a track in full 44.1 kHz stereo.
///
/// There is no fallback to a mono decode with a short timeout: a truncated result would end up in
/// the stem cache permanently.
fn decode_input(path: &Path) -> Result<(Vec<f32>, Vec<f32>, u32), AudioEngineError> {
    let uri = crate::uri::media_uri(&path.to_string_lossy());
    decode_stereo_for_stems(&uri, STEM_LIMIT_MS as f64 / 1000.0)
        .map_err(|e| AudioEngineError::Pipeline(format!("Decoding failed: {e}")))
}

/// Runs `f` over both channels at the same time.
fn stereo_map(signal: &Stereo, f: impl Fn(&[f32]) -> Vec<f32> + Sync) -> Stereo {
    std::thread::scope(|scope| {
        let right = scope.spawn(|| f(&signal.1));
        let left = f(&signal.0);
        match right.join() {
            Ok(right) => (left, right),
            Err(panic) => std::panic::resume_unwind(panic),
        }
    })
}

/// Replaces every sample of `target` by what `f` makes of it and the same sample of `other`.
fn combine(target: &mut Stereo, other: &Stereo, f: impl Fn(f32, f32) -> f32) {
    for (target, other) in [(&mut target.0, &other.0), (&mut target.1, &other.1)] {
        for (t, &o) in target.iter_mut().zip(other) {
            *t = f(*t, o);
        }
    }
}

#[cfg(test)]
#[path = "stem_separator_test.rs"]
mod tests;
