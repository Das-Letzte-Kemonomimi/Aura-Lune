//! Live loudness (ITU-R BS.1770 K-weighting, EBU R128 windows) of what the listener hears.

use super::history::{Located, SampleHistory};
use ebur128::{EbuR128, Mode};
use tracing::warn;

/// The windows are read this often: summing them up 60 times a second would be wasted work.
const READINGS_PER_SEC: u64 = 10;
/// Audio fed after a jump, so the short-term window is full again.
const SHORT_TERM_SECS: u64 = 3;

/// Loudness in LUFS; silence is minus infinity.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Loudness {
    /// Over the last 400 ms.
    pub momentary: f32,
    /// Over the last 3 s.
    pub short_term: f32,
}

impl Loudness {
    pub const SILENT: Self = Self {
        momentary: f32::NEG_INFINITY,
        short_term: f32::NEG_INFINITY,
    };
}

pub(super) struct LoudnessMeter {
    /// `None` when the sample rate is not supported.
    meter: Option<EbuR128>,
    /// The meter has heard everything up to this frame.
    fed_until: u64,
    /// Frame at which the windows were last read.
    read_at: Option<u64>,
    reading: Loudness,
    samples: Vec<f32>,
}

impl LoudnessMeter {
    pub(super) fn new(sample_rate: u32) -> Self {
        let meter = EbuR128::new(2, sample_rate, Mode::S)
            .inspect_err(|e| warn!("No loudness meter at {sample_rate} Hz: {e}"))
            .ok();
        Self {
            meter,
            fed_until: 0,
            read_at: None,
            reading: Loudness::SILENT,
            samples: Vec::new(),
        }
    }

    /// Feeds what was heard since the last call and returns the current reading.
    pub(super) fn measure(&mut self, history: &SampleHistory, at: &Located) -> Loudness {
        let Some(meter) = &mut self.meter else {
            return Loudness::SILENT;
        };
        let rate = u64::from(history.sample_rate());
        let interval = rate / READINGS_PER_SEC;
        // Tracks that follow each other without a gap are neighbours in the history as well. Any
        // larger step is a seek or a pause: start again with the audio before the new position.
        let is_continued = self.read_at.is_some() && at.frame.abs_diff(self.fed_until) <= interval;
        if !is_continued {
            meter.reset();
            self.read_at = None;
            self.fed_until = at
                .frame
                .saturating_sub(SHORT_TERM_SECS * rate)
                .max(at.run.start);
        }
        if at.frame > self.fed_until {
            self.samples.clear();
            let heard = history.frames(self.fed_until..at.frame);
            self.samples.extend(heard.flatten());
            self.fed_until = at.frame;
            if let Err(e) = meter.add_frames_f32(&self.samples) {
                warn!("Loudness measurement failed: {e}");
                self.meter = None;
                return Loudness::SILENT;
            }
        }
        if self
            .read_at
            .is_none_or(|read_at| at.frame.abs_diff(read_at) >= interval)
        {
            let level = |reading: Result<f64, _>| reading.map_or(f32::NEG_INFINITY, |l| l as f32);
            self.reading = Loudness {
                momentary: level(meter.loudness_momentary()),
                short_term: level(meter.loudness_shortterm()),
            };
            self.read_at = Some(at.frame);
        }
        self.reading
    }
}
