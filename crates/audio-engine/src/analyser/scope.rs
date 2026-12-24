//! Oscilloscope trace: the waveform around the heard position, held still by a trigger.

use super::frame::LEVEL_FULL_RANGE;
use super::history::{Located, SampleHistory};
use std::f32::consts::TAU;

/// Points per channel (`SCOPE_POINTS` in `src/state/visualizerFeed.ts`).
pub const SCOPE_POINTS: usize = 400;
/// Width of the trace: one period of a 40 Hz bass.
pub const SCOPE_SECS: f64 = 0.025;
/// How far from the heard position the trigger may lie: half a period at 31 Hz.
const SEARCH_SECS: f64 = 0.016;
/// Audio on each side of the heard position: search, half a trace and some room for the filter.
const REACH_SECS: f64 = 0.032;
/// The trigger follows the bass of the music, not the ripples of the treble on top of it.
const TRIGGER_CUTOFF_HZ: f32 = 300.0;
/// The signal must fall this far below zero (share of its peak) before a rise counts again.
const HYSTERESIS: f32 = 0.3;
/// The right channel triggers only when it has this much more energy than the left one.
const RIGHT_TRIGGER_RATIO: f32 = 4.0;

#[derive(Debug, Clone, PartialEq)]
pub struct ScopeTrace {
    /// Amplitude of a point of ±127 (1 = 0 dBFS). It follows the signal, so quiet music keeps the
    /// full 8 bits.
    pub range: f32,
    /// Left and right.
    pub points: [[i8; SCOPE_POINTS]; 2],
}

impl ScopeTrace {
    pub const FLAT: Self = Self {
        range: 0.0,
        points: [[0; SCOPE_POINTS]; 2],
    };
}

/// Low-pass without a phase shift (one pole forwards, then backwards), so its zero crossings stay
/// where those of the signal are.
fn smooth(signal: &mut [f32], sample_rate: u32) {
    let keep = (-TAU * TRIGGER_CUTOFF_HZ / sample_rate as f32).exp();
    // Not the first sample: before filtering it can be far larger than anything that comes out.
    let mut state = 0.0;
    let mut step = |value: &mut f32| {
        state = *value + keep * (state - *value);
        *value = state;
    };
    signal.iter_mut().for_each(&mut step);
    signal.iter_mut().rev().for_each(&mut step);
}

/// The rising zero crossing closest to `around` within `search` samples, between two samples.
fn trigger(signal: &[f32], around: f64, search: f64) -> Option<f64> {
    let peak = signal.iter().fold(0.0f32, |peak, s| peak.max(s.abs()));
    let mut is_armed = false;
    let mut best: Option<f64> = None;
    for (i, pair) in signal.windows(2).enumerate() {
        let (before, after) = (pair[0], pair[1]);
        is_armed |= before < -HYSTERESIS * peak;
        if !is_armed || before >= 0.0 || after < 0.0 {
            continue;
        }
        is_armed = false;
        let crossing = i as f64 + f64::from(before / (before - after));
        let distance = (crossing - around).abs();
        if distance <= search && best.is_none_or(|best| distance < (best - around).abs()) {
            best = Some(crossing);
        }
    }
    best
}

/// Running sum of a channel, for the mean over any stretch, also between samples.
#[derive(Default)]
struct Sums(Vec<f64>);

impl Sums {
    fn load(&mut self, channel: impl Iterator<Item = f32>) {
        let mut total = 0.0;
        let sums = channel.map(|sample| {
            total += f64::from(sample);
            total
        });
        self.0.clear();
        self.0.extend(std::iter::once(0.0).chain(sums));
    }

    /// Sum up to `position`, where sample `i` covers `i - 0.5 .. i + 0.5`.
    fn until(&self, position: f64) -> f64 {
        let last = self.0.len() - 1;
        let position = (position + 0.5).clamp(0.0, last as f64);
        let index = (position as usize).min(last.saturating_sub(1));
        let next = self.0[(index + 1).min(last)];
        self.0[index] + (next - self.0[index]) * (position - index as f64)
    }
}

/// Work buffers of [`trace`], kept from one frame to the next.
#[derive(Default)]
pub(super) struct ScopeScratch {
    frames: Vec<[f32; 2]>,
    signal: Vec<f32>,
    sums: Sums,
}

/// The trace around `at`, with the trigger in its middle. Without a trigger (silence, noise, very
/// deep bass) it is centred on the heard position.
pub(super) fn trace(
    history: &SampleHistory,
    at: &Located,
    scratch: &mut ScopeScratch,
) -> ScopeTrace {
    let ScopeScratch {
        frames,
        signal,
        sums,
    } = scratch;
    let rate = f64::from(history.sample_rate());
    let reach = (REACH_SECS * rate) as u64;
    let window = at.window(reach, 2 * reach);
    let half = SCOPE_SECS * rate / 2.0;
    // At the very start or end of the audio the trace stops moving with the position.
    let heard =
        (at.frame.saturating_sub(window.start) as f64).clamp(half, (2 * reach) as f64 - half);
    frames.clear();
    frames.extend(history.frames(window));

    let energy = |channel: usize| frames.iter().map(|f| f[channel] * f[channel]).sum::<f32>();
    let source = usize::from(energy(1) > RIGHT_TRIGGER_RATIO * energy(0));
    signal.clear();
    signal.extend(frames.iter().map(|frame| frame[source]));
    smooth(signal, history.sample_rate());
    let search = SEARCH_SECS * rate;
    let start = trigger(signal, heard, search).unwrap_or(heard) - half;

    // Every point is the mean of its stretch, so the treble does not alias into slow waves.
    let step = 2.0 * half / SCOPE_POINTS as f64;
    let traces = [0, 1].map(|channel| {
        sums.load(frames.iter().map(|frame| frame[channel]));
        let mut before = sums.until(start);
        std::array::from_fn::<f32, SCOPE_POINTS, _>(|i| {
            let after = sums.until(start + (i + 1) as f64 * step);
            let mean = (after - before) / step;
            before = after;
            mean as f32
        })
    });
    let range = traces
        .iter()
        .flatten()
        .fold(0.0f32, |range, value| range.max(value.abs()))
        .min(LEVEL_FULL_RANGE);
    if range == 0.0 {
        return ScopeTrace::FLAT;
    }
    // A cast to `i8` saturates.
    let points = traces.map(|trace| trace.map(|value| (value / range * 127.0).round() as i8));
    ScopeTrace { range, points }
}
