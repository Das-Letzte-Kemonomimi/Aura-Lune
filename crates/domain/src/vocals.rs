//! Finds where a separated vocal track is sung, to place lyrics that have no times.

use serde::{Deserialize, Serialize};

/// A stretch of singing without a noticeable pause.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct VocalStretch {
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Length of the RMS window.
const WINDOW_MS: u64 = 50;
/// Consonants shorter than this do not split a stretch; a breath between two lines does.
const MIN_PAUSE_MS: u64 = 200;
/// Clicks and leaked drum hits shorter than this are not singing.
const MIN_STRETCH_MS: u64 = 250;
/// The threshold lies this far up from the quiet level to the loud level of the track…
const THRESHOLD_POSITION: f64 = 0.4;
/// …but always within this many decibels below the loud level.
const THRESHOLD_BELOW_LOUD_DB: std::ops::RangeInclusive<f64> = 10.0..=30.0;
/// A track whose loud parts are below this level holds no vocals.
const MIN_LOUD_DB: f64 = -50.0;
/// Shares of the track that may be sung. Outside them the separation did not work.
const PLAUSIBLE_SHARE: std::ops::RangeInclusive<f64> = 0.03..=0.92;

/// Collects the level of a mono vocal track in chunks, keeping one number per 50 ms.
#[derive(Debug, Clone)]
pub struct VocalScanner {
    window: usize,
    sum_sq: f64,
    len: usize,
    levels_db: Vec<f32>,
}

impl VocalScanner {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            window: ((u64::from(sample_rate) * WINDOW_MS) / 1000).max(1) as usize,
            sum_sq: 0.0,
            len: 0,
            levels_db: Vec::new(),
        }
    }

    /// Adds the next chunk of samples.
    pub fn push(&mut self, samples: &[f32]) {
        for &sample in samples {
            self.sum_sq += f64::from(sample) * f64::from(sample);
            self.len += 1;
            if self.len == self.window {
                let rms = (self.sum_sq / self.len as f64).sqrt();
                self.levels_db.push((20.0 * rms.max(1e-6).log10()) as f32);
                self.sum_sq = 0.0;
                self.len = 0;
            }
        }
    }

    /// The sung stretches in order. Empty when the track does not show where the singing is:
    /// it is silent, or other instruments leaked into nearly all of it.
    pub fn finish(self) -> Vec<VocalStretch> {
        let Some(threshold) = threshold_db(&self.levels_db) else {
            return Vec::new();
        };
        let mut stretches: Vec<VocalStretch> = Vec::new();
        for (i, level) in self.levels_db.iter().enumerate() {
            if f64::from(*level) < threshold {
                continue;
            }
            let start_ms = i as u64 * WINDOW_MS;
            let end_ms = start_ms + WINDOW_MS;
            match stretches.last_mut() {
                Some(last) if start_ms - last.end_ms < MIN_PAUSE_MS => last.end_ms = end_ms,
                _ => stretches.push(VocalStretch { start_ms, end_ms }),
            }
        }
        stretches.retain(|s| s.end_ms - s.start_ms >= MIN_STRETCH_MS);

        let sung: u64 = stretches.iter().map(|s| s.end_ms - s.start_ms).sum();
        let share = sung as f64 / (self.levels_db.len() as u64 * WINDOW_MS) as f64;
        if PLAUSIBLE_SHARE.contains(&share) {
            stretches
        } else {
            Vec::new()
        }
    }
}

/// Relative to the track itself, because the quiet parts of a separated stem range from digital
/// silence to clearly audible leaks of the other instruments.
fn threshold_db(levels_db: &[f32]) -> Option<f64> {
    let mut sorted = levels_db.to_vec();
    sorted.sort_by(f32::total_cmp);
    let at = |share: f64| {
        let index = (sorted.len().checked_sub(1)? as f64 * share) as usize;
        sorted.get(index).map(|level| f64::from(*level))
    };
    let (quiet, loud) = (at(0.1)?, at(0.95)?);
    if loud < MIN_LOUD_DB {
        return None;
    }
    let below_loud = (loud - quiet) * (1.0 - THRESHOLD_POSITION);
    Some(
        loud - below_loud.clamp(
            *THRESHOLD_BELOW_LOUD_DB.start(),
            *THRESHOLD_BELOW_LOUD_DB.end(),
        ),
    )
}
