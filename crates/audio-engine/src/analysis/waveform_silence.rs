//! One decode feeding both the spectral seekbar waveform and the silence scanner.
//!
//! On the first play of a track with silence trimming on, the waveform and the silence bounds
//! are both missing, and each would otherwise run its own full 22.05 kHz decode.

use super::silence::LimitedSilenceScanner;
use super::*;
use crate::AnalysisError;
use domain::analysis::TrackWaveformData;
use std::sync::atomic::{AtomicBool, Ordering};

/// Waveform and silence bounds from one decode.
#[derive(Debug)]
pub struct WaveformAndSilence {
    /// `None` when the decode was cancelled before the end, produced no samples, or stopped early
    /// in a track of unknown length.
    pub waveform: Option<TrackWaveformData>,
    /// The same waveform at full resolution. `None` when the decode was cancelled or produced no
    /// samples; one that stopped early has fewer frames.
    pub detail: Option<WaveformDetail>,
    /// Same contract as [`detect_silence_bounds`]: `Ok(None)` for silent tracks or a cancel.
    pub silence: Result<Option<domain::SilenceBounds>, AnalysisError>,
}

/// Decodes a track once and returns its spectral waveform (`count` buckets, as
/// [`extract_track_waveform_spectrum`]) and its silence bounds (as [`detect_silence_bounds`]).
/// A cancel stops the decode and returns neither.
pub fn analyze_waveform_and_silence(
    uri_or_path: &str,
    count: usize,
    track_id: Option<i64>,
    threshold_db: f64,
    expected_duration_ms: Option<u64>,
    cancel: Option<&AtomicBool>,
) -> Result<WaveformAndSilence, AnalysisError> {
    let cancelled = || cancel.is_some_and(|c| c.load(Ordering::Relaxed));
    let session = DecodeSession::open(uri_or_path, ANALYSIS_SAMPLE_RATE, 2)?;
    let mut waveform = SpectralWaveformAccumulator::new(ANALYSIS_SAMPLE_RATE);
    let mut silence = LimitedSilenceScanner::new(threshold_db);
    let mut mono = Vec::new();
    let end = session.run(MAX_DECODE, |chunk| {
        let stereo = chunk.as_chunks::<2>().0;
        waveform.push(stereo);
        // The bounds come from the mono mix, as in [`detect_silence_bounds`].
        mono.clear();
        mono.extend(stereo.iter().map(|[left, right]| 0.5 * (left + right)));
        silence.push(&mono);
        !cancelled()
    });
    if cancelled() {
        return Ok(WaveformAndSilence {
            waveform: None,
            detail: None,
            silence: Ok(None),
        });
    }
    let decoded =
        (!waveform.is_empty()).then(|| finish_decode(waveform, &end, &session, count, track_id));
    let (waveform, detail) = match decoded {
        Some(decoded) => (decoded.waveform.ok(), Some(decoded.detail)),
        None => (None, None),
    };
    Ok(WaveformAndSilence {
        waveform,
        detail,
        silence: silence.finish(end, expected_duration_ms),
    })
}
