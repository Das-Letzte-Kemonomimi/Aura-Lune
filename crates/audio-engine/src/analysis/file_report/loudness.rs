//! EBU R128 loudness and true peak, with the moments they were reached.

use crate::AnalysisError;
use domain::audio_report::{LoudnessSummary, TimedLevel, amplitude_db};
use ebur128::{EbuR128, Mode};

/// The meter is read ten times a second.
const BLOCKS_PER_SEC: u32 = 10;
const MOMENTARY_MS: u64 = 400;
const SHORT_TERM_MS: u64 = 3_000;

pub(super) struct LoudnessMeter {
    meter: EbuR128,
    rate: u32,
    block_samples: usize,
    channels: usize,
    pending: Vec<f32>,
    frames: u64,
    /// Highest amplitude between the samples and the block it is in.
    true_peak: (f64, u64),
    max_momentary: Option<TimedLevel>,
    max_short_term: Option<TimedLevel>,
}

fn meter_error(e: ebur128::Error) -> AnalysisError {
    format!("Loudness measurement failed: {e}").into()
}

/// Keeps the louder of the two; silence reads as minus infinity and never counts.
fn keep_louder(best: &mut Option<TimedLevel>, level: f64, at_ms: u64) {
    if level.is_finite() && best.is_none_or(|b| level > b.level) {
        *best = Some(TimedLevel { level, at_ms });
    }
}

impl LoudnessMeter {
    pub(super) fn new(rate: u32, channels: usize) -> Result<Self, AnalysisError> {
        let mode = Mode::I | Mode::LRA | Mode::TRUE_PEAK;
        Ok(Self {
            meter: EbuR128::new(channels as u32, rate, mode).map_err(meter_error)?,
            rate,
            block_samples: (rate / BLOCKS_PER_SEC).max(1) as usize * channels,
            channels,
            pending: Vec::new(),
            frames: 0,
            true_peak: (0.0, 0),
            max_momentary: None,
            max_short_term: None,
        })
    }

    pub(super) fn push(&mut self, samples: &[f32]) -> Result<(), AnalysisError> {
        self.pending.extend_from_slice(samples);
        let pending = std::mem::take(&mut self.pending);
        let mut blocks = pending.chunks_exact(self.block_samples);
        for block in &mut blocks {
            self.read_block(block)?;
        }
        let read = pending.len() - blocks.remainder().len();
        self.pending = pending;
        self.pending.drain(..read);
        Ok(())
    }

    fn ms(&self) -> u64 {
        self.frames * 1000 / u64::from(self.rate)
    }

    fn read_block(&mut self, block: &[f32]) -> Result<(), AnalysisError> {
        let start_ms = self.ms();
        self.meter.add_frames_f32(block).map_err(meter_error)?;
        self.frames += (block.len() / self.channels) as u64;
        for channel in 0..self.channels {
            let peak = self
                .meter
                .prev_true_peak(channel as u32)
                .map_err(meter_error)?;
            if peak > self.true_peak.0 {
                self.true_peak = (peak, start_ms);
            }
        }
        let now = self.ms();
        // Before a window is full it still holds silence from before the start.
        if now >= MOMENTARY_MS {
            let level = self.meter.loudness_momentary().map_err(meter_error)?;
            keep_louder(&mut self.max_momentary, level, now - MOMENTARY_MS);
        }
        if now >= SHORT_TERM_MS {
            let level = self.meter.loudness_shortterm().map_err(meter_error)?;
            keep_louder(&mut self.max_short_term, level, now - SHORT_TERM_MS);
        }
        Ok(())
    }

    /// The loudness, and the true peak in dBTP.
    pub(super) fn finish(mut self) -> Result<(LoudnessSummary, Option<TimedLevel>), AnalysisError> {
        let rest = std::mem::take(&mut self.pending);
        if !rest.is_empty() {
            self.read_block(&rest)?;
        }
        let finite = |value: f64| value.is_finite().then_some(value);
        let integrated = self.meter.loudness_global().map_err(meter_error)?;
        // The range compares 3 s windows, so a shorter track has none.
        let range_lu = if self.ms() >= SHORT_TERM_MS {
            finite(self.meter.loudness_range().map_err(meter_error)?)
        } else {
            None
        };
        let (peak, at_ms) = self.true_peak;
        let summary = LoudnessSummary {
            integrated_lufs: finite(integrated),
            range_lu,
            max_momentary: self.max_momentary,
            max_short_term: self.max_short_term,
        };
        let true_peak = amplitude_db(peak).map(|level| TimedLevel { level, at_ms });
        Ok((summary, true_peak))
    }
}
