//! Silence at both ends of a track and inside it.

use domain::audio_report::{SilenceSummary, SilentGap};

const WINDOW_MS: u32 = 20;
/// RMS below this counts as silence.
const THRESHOLD_DB: f64 = -60.0;
/// Shorter pauses belong to the music.
const MIN_GAP_MS: u64 = 500;
/// A damaged file can have thousands; the report only needs to show that there are many.
const MAX_GAPS: usize = 100;

pub(super) struct SilenceMap {
    rate: u32,
    channels: usize,
    window_frames: usize,
    /// Mean square below which a window is silent.
    threshold: f64,
    sum_sq: f64,
    filled: usize,
    frames: u64,
    /// Where the current silence began.
    silent_since: Option<u64>,
    heard_sound: bool,
    summary: SilenceSummary,
}

impl SilenceMap {
    pub(super) fn new(rate: u32, channels: usize) -> Self {
        Self {
            rate,
            channels,
            window_frames: (rate * WINDOW_MS / 1000).max(1) as usize,
            threshold: 10f64.powf(THRESHOLD_DB / 10.0),
            sum_sq: 0.0,
            filled: 0,
            frames: 0,
            silent_since: None,
            heard_sound: false,
            summary: SilenceSummary::default(),
        }
    }

    pub(super) fn push(&mut self, samples: &[f32]) {
        for frame in samples.chunks_exact(self.channels) {
            self.sum_sq += frame
                .iter()
                .map(|&s| f64::from(s) * f64::from(s))
                .sum::<f64>();
            self.filled += 1;
            if self.filled == self.window_frames {
                self.close_window();
            }
        }
    }

    fn ms(&self, frame: u64) -> u64 {
        frame * 1000 / u64::from(self.rate)
    }

    fn close_window(&mut self) {
        let start = self.frames;
        let mean_square = self.sum_sq / (self.filled * self.channels) as f64;
        self.frames += self.filled as u64;
        self.sum_sq = 0.0;
        self.filled = 0;
        if mean_square <= self.threshold {
            self.silent_since.get_or_insert(start);
            return;
        }
        if let Some(since) = self.silent_since.take() {
            let gap = SilentGap {
                start_ms: self.ms(since),
                end_ms: self.ms(start),
            };
            if !self.heard_sound {
                self.summary.leading_ms = gap.end_ms;
            } else if gap.end_ms - gap.start_ms >= MIN_GAP_MS && self.summary.gaps.len() < MAX_GAPS
            {
                self.summary.gaps.push(gap);
            }
        }
        self.heard_sound = true;
    }

    /// A track without any sound is all leading silence.
    pub(super) fn finish(mut self) -> SilenceSummary {
        if self.filled > 0 {
            self.close_window();
        }
        let end = self.ms(self.frames);
        if let Some(since) = self.silent_since {
            let length = end - self.ms(since);
            if self.heard_sound {
                self.summary.trailing_ms = length;
            } else {
                self.summary.leading_ms = length;
            }
        }
        self.summary
    }
}
