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
use crate::hpss::separate_stereo_hpss;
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
use std::path::{Path, PathBuf};
use tracing::{debug, info};

use filters::{Filters, Stage};

pub type ProgressCallback = Box<dyn FnMut(f32, &str) + Send>;

/// A stereo signal (left, right).
type Stereo = (Vec<f32>, Vec<f32>);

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
        let input_path = input_path.as_ref();
        if !input_path.exists() {
            return Err(AudioEngineError::FileNotFound(
                input_path.display().to_string(),
            ));
        }

        let file_hash = cached_file_sha256(input_path)
            .map_err(|e| AudioEngineError::Io(std::io::Error::other(e)))?;

        let stems_dir = get_stems_cache_dir().join(&file_hash);
        let vocals_path = stems_dir.join("vocals.wav");
        let drums_path = stems_dir.join("drums.wav");
        let bass_path = stems_dir.join("bass.wav");
        let other_path = stems_dir.join("other.wav");
        let result = StemSeparationData {
            track_id,
            file_hash,
            model_name: BUILT_IN_STEM_ENGINE_ID.to_string(),
            stems_dir: stems_dir.to_string_lossy().to_string(),
            vocals_path: vocals_path.to_string_lossy().to_string(),
            drums_path: drums_path.to_string_lossy().to_string(),
            bass_path: bass_path.to_string_lossy().to_string(),
            other_path: other_path.to_string_lossy().to_string(),
            piano_path: None,
            guitar_path: None,
        };

        // 1. Check whether the stems were generated before (cache hit)
        if vocals_path.exists() && drums_path.exists() && bass_path.exists() && other_path.exists()
        {
            debug!(
                "Stems for hash {} found in the cache: {}",
                result.file_hash,
                stems_dir.display()
            );
            return Ok(result);
        }

        // 2. Decode up to 360 seconds of input in full 44.1 kHz stereo
        if let Some(ref mut cb) = progress_cb {
            cb(0.10, "Decoding the source track (stereo 44.1 kHz)...");
        }

        let uri = crate::uri::media_uri(&input_path.to_string_lossy());
        // No fallback to a mono decode with a short timeout: a truncated result would end up
        // in the stem cache permanently.
        let (left, right, sample_rate) = decode_stereo_for_stems(&uri, 360.0)
            .map_err(|e| AudioEngineError::Pipeline(format!("Decoding failed: {e}")))?;

        if let Some(ref mut cb) = progress_cb {
            cb(0.30, "Spectral HPSS and stereo panorama separation...");
        }

        // 3. Spectral HPSS (harmonic-percussive source separation)
        // Extracts percussive transients across the full range plus vocal and bass harmonics
        let stems = separate_stereo_hpss(left, right, sample_rate, progress_cb.as_deref_mut());

        if let Some(ref mut cb) = progress_cb {
            cb(
                0.88,
                "Writing lossless WAV tracks (stereo 44.1 kHz) to the cache...",
            );
        }

        fs::create_dir_all(&stems_dir)?;
        for (path, stem) in [
            (&vocals_path, stems.vocals),
            (&drums_path, stems.drums),
            (&bass_path, stems.bass),
            (&other_path, stems.other),
        ] {
            write_wav_file_stereo(path, &stem.0, &stem.1, sample_rate)?;
        }

        if let Some(ref mut cb) = progress_cb {
            cb(1.00, "Stem separation finished.");
        }

        info!(
            "Split track {} into 4 stems in {}",
            track_id,
            stems_dir.display()
        );

        Ok(result)
    }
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

/// `acc += x`, sample by sample.
fn add_in_place(acc: &mut Stereo, x: &Stereo) {
    for (a, b) in [(&mut acc.0, &x.0), (&mut acc.1, &x.1)] {
        a.iter_mut().zip(b.iter()).for_each(|(a, &b)| *a += b);
    }
}

/// `target −= x`, sample by sample.
fn subtract_in_place(target: &mut Stereo, x: &Stereo) {
    for (t, b) in [(&mut target.0, &x.0), (&mut target.1, &x.1)] {
        t.iter_mut().zip(b.iter()).for_each(|(t, &b)| *t -= b);
    }
}

/// `target = x − target`, sample by sample.
fn reverse_subtract_in_place(target: &mut Stereo, x: &Stereo) {
    for (t, b) in [(&mut target.0, &x.0), (&mut target.1, &x.1)] {
        t.iter_mut().zip(b.iter()).for_each(|(t, &b)| *t = b - *t);
    }
}

#[cfg(test)]
#[path = "stem_separator_test.rs"]
mod tests;
