//! Finds where a separated vocal stem is sung.

use super::decode::{ANALYSIS_SAMPLE_RATE, DecodeEnd, DecodeSession};
use crate::AnalysisError;
use domain::vocals::{VocalScanner, VocalStretch};
use std::time::Duration;

const MAX_DECODE: Duration = Duration::from_secs(20);

/// The sung stretches of a separated vocal stem, empty when they cannot be told (see
/// [`VocalScanner::finish`]). Blocking. The stem is streamed, never held in memory.
pub fn detect_vocal_stretches(uri_or_path: &str) -> Result<Vec<VocalStretch>, AnalysisError> {
    let session = DecodeSession::open(uri_or_path, ANALYSIS_SAMPLE_RATE, 1)?;
    let mut scanner = VocalScanner::new(ANALYSIS_SAMPLE_RATE);
    let end = session.run(MAX_DECODE, |chunk| {
        scanner.push(chunk);
        true
    });
    // Half a stem would place every line in the first half of the song.
    match end {
        DecodeEnd::Eos => Ok(scanner.finish()),
        DecodeEnd::Failed(e) => Err(format!("Failed to decode the vocals: {e}").into()),
        DecodeEnd::TimedOut | DecodeEnd::Stopped => Err(AnalysisError::Timeout(
            "Timed out decoding the vocals".to_string(),
        )),
    }
}
