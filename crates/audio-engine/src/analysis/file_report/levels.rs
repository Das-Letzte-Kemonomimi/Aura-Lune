//! Peak, RMS, DC offset, clipping and channel correlation.

use domain::audio_report::Clipping;

/// Full scale. The highest 16-bit sample is 32767/32768, just below 1.0.
const FULL_SCALE: f32 = 0.9999;
/// Fewer samples in a row at full scale can be an ordinary peak.
const MIN_CLIPPED_RUN: u64 = 3;

#[derive(Clone, Copy, Default)]
struct ChannelMeter {
    peak: f32,
    peak_frame: u64,
    sum: f64,
    sum_sq: f64,
    run: u64,
    clipping: ClippedRuns,
}

#[derive(Debug, Clone, Copy, Default)]
struct ClippedRuns {
    events: u64,
    samples: u64,
    first_frame: Option<u64>,
    longest: u64,
    longest_frame: Option<u64>,
}

impl ChannelMeter {
    fn push(&mut self, sample: f32, frame: u64) {
        let magnitude = sample.abs();
        if magnitude > self.peak {
            self.peak = magnitude;
            self.peak_frame = frame;
        }
        let value = f64::from(sample);
        self.sum += value;
        self.sum_sq += value * value;
        if magnitude >= FULL_SCALE {
            self.run += 1;
        } else if self.run > 0 {
            self.close_run(frame);
        }
    }

    /// `frame` is the first one after the run.
    fn close_run(&mut self, frame: u64) {
        let run = std::mem::take(&mut self.run);
        if run < MIN_CLIPPED_RUN {
            return;
        }
        let start = frame - run;
        let totals = &mut self.clipping;
        totals.events += 1;
        totals.samples += run;
        totals.first_frame.get_or_insert(start);
        if run > totals.longest {
            totals.longest = run;
            totals.longest_frame = Some(start);
        }
    }
}

pub(super) struct LevelMeter {
    channels: Vec<ChannelMeter>,
    frames: u64,
    /// Sum of L*R, only used for two channels.
    product: f64,
}

pub(super) struct ChannelTotals {
    pub(super) peak: f64,
    pub(super) peak_frame: u64,
    pub(super) mean: f64,
    pub(super) mean_square: f64,
    clipping: ClippedRuns,
}

pub(super) struct LevelTotals {
    pub(super) frames: u64,
    pub(super) channels: Vec<ChannelTotals>,
    /// Mean of L*R; `None` unless the file has two channels.
    pub(super) mean_product: Option<f64>,
}

impl LevelMeter {
    pub(super) fn new(channels: usize) -> Self {
        Self {
            channels: vec![ChannelMeter::default(); channels],
            frames: 0,
            product: 0.0,
        }
    }

    pub(super) fn push(&mut self, samples: &[f32]) {
        for frame in samples.chunks_exact(self.channels.len()) {
            for (meter, &sample) in self.channels.iter_mut().zip(frame) {
                meter.push(sample, self.frames);
            }
            if let [left, right] = frame {
                self.product += f64::from(*left) * f64::from(*right);
            }
            self.frames += 1;
        }
    }

    pub(super) fn finish(mut self) -> LevelTotals {
        let frames = self.frames;
        let count = frames.max(1) as f64;
        for meter in &mut self.channels {
            meter.close_run(frames);
        }
        LevelTotals {
            frames,
            mean_product: (self.channels.len() == 2).then_some(self.product / count),
            channels: self
                .channels
                .iter()
                .map(|meter| ChannelTotals {
                    peak: f64::from(meter.peak),
                    peak_frame: meter.peak_frame,
                    mean: meter.sum / count,
                    mean_square: meter.sum_sq / count,
                    clipping: meter.clipping,
                })
                .collect(),
        }
    }
}

impl LevelTotals {
    pub(super) fn clipping(&self, to_ms: impl Fn(u64) -> u64) -> Clipping {
        let runs = || self.channels.iter().map(|ch| ch.clipping);
        let longest = runs()
            .filter(|run| run.events > 0)
            .max_by_key(|run| (run.longest, std::cmp::Reverse(run.longest_frame)));
        Clipping {
            events: runs().map(|run| run.events).sum(),
            samples: runs().map(|run| run.samples).sum(),
            first_at_ms: runs().filter_map(|run| run.first_frame).min().map(&to_ms),
            longest_at_ms: longest.and_then(|run| run.longest_frame).map(&to_ms),
        }
    }
}
