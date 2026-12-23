//! The last seconds of analysed audio, looked up by the position the listener hears.

use std::collections::VecDeque;
use std::ops::Range;

/// Longer than the largest output buffer (4 s), which the analyser runs ahead of the listener by.
const HISTORY_SECS: usize = 5;
/// A block this close to the end of the previous one continues it.
const JOIN_TOLERANCE_SECS: f64 = 0.02;
/// How far outside the stored audio a position may lie and still show its edge.
const EDGE_SLACK_SECS: f64 = 0.25;

/// Uninterrupted audio: `start..end` counts frames since the history began.
#[derive(Debug, Clone, Copy)]
struct Run {
    start: u64,
    end: u64,
    /// Stream time (s) of `end`.
    end_time: f64,
}

/// Where a position lies in the history.
#[derive(Debug, Clone, PartialEq)]
pub struct Located {
    /// Frame heard at that position.
    pub frame: u64,
    /// The uninterrupted audio around it.
    pub run: Range<u64>,
}

impl Located {
    /// `length` frames of which `before` lie before the position, moved inwards at the ends of the
    /// uninterrupted audio (which must be at least that long).
    pub(super) fn window(&self, before: u64, length: u64) -> Range<u64> {
        let last_start = self.run.end.saturating_sub(length).max(self.run.start);
        let start = self.frame.saturating_sub(before);
        let start = start.clamp(self.run.start, last_start);
        start..start + length
    }
}

/// Ring of stereo frames with their stream time.
///
/// A seek or a track change starts a new run, because stream time jumps there. The old run stays
/// until it is overwritten: at a gapless change the listener is still hearing it.
#[derive(Debug, Default)]
pub struct SampleHistory {
    frames: Vec<[f32; 2]>,
    written: u64,
    sample_rate: u32,
    runs: VecDeque<Run>,
}

impl SampleHistory {
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Appends frames whose first one plays at stream time `time` (s).
    pub fn push(
        &mut self,
        time: f64,
        sample_rate: u32,
        frames: impl ExactSizeIterator<Item = [f32; 2]>,
    ) {
        if sample_rate == 0 {
            return;
        }
        if sample_rate != self.sample_rate {
            *self = Self {
                frames: vec![[0.0; 2]; sample_rate as usize * HISTORY_SECS],
                sample_rate,
                ..Self::default()
            };
        }
        let count = frames.len() as u64;
        let end_time = time + count as f64 / f64::from(sample_rate);
        let continued = self
            .runs
            .back_mut()
            .filter(|run| (run.end_time - time).abs() < JOIN_TOLERANCE_SECS);
        match continued {
            Some(run) => {
                run.end += count;
                run.end_time = end_time;
            }
            None => self.runs.push_back(Run {
                start: self.written,
                end: self.written + count,
                end_time,
            }),
        }
        let capacity = self.frames.len() as u64;
        for frame in frames {
            self.frames[(self.written % capacity) as usize] = frame;
            self.written += 1;
        }
        let oldest = self.written.saturating_sub(capacity);
        while self.runs.front().is_some_and(|run| run.end <= oldest) {
            self.runs.pop_front();
        }
        if let Some(run) = self.runs.front_mut() {
            run.start = run.start.max(oldest);
        }
    }

    /// Finds stream time `time` (s), in the newest audio that has it.
    pub fn locate(&self, time: f64) -> Option<Located> {
        let rate = f64::from(self.sample_rate);
        [0.0, EDGE_SLACK_SECS].into_iter().find_map(|slack| {
            self.runs.iter().rev().find_map(|run| {
                let length = (run.end - run.start) as f64 / rate;
                let before_end = run.end_time - time;
                if before_end < -slack || before_end > length + slack {
                    return None;
                }
                let back = (before_end.max(0.0) * rate).round() as u64;
                Some(Located {
                    frame: run.end.saturating_sub(back).max(run.start),
                    run: run.start..run.end,
                })
            })
        })
    }

    /// The frames of a range inside a run returned by [`Self::locate`].
    pub fn frames(&self, range: Range<u64>) -> impl Iterator<Item = [f32; 2]> + '_ {
        let capacity = self.frames.len().max(1) as u64;
        range.map(move |frame| self.frames[(frame % capacity) as usize])
    }
}
