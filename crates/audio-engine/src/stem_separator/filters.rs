//! The filters that split a channel into drums, bass, vocals and the rest.

use super::*;

/// One second-order biquad stage of a filter chain (cutoff in Hz, Q = 0.707).
#[derive(Clone, Copy)]
pub(super) enum Stage {
    Lpf(f64),
    Hpf(f64),
}

/// Biquad coefficients normalised by `a0`: `(b0, b1, b2, a1, a2)`.
pub(super) type Coeffs = (f64, f64, f64, f64, f64);

const FILTER_Q: f64 = 0.707;

pub(super) struct Filters {
    pub(super) sample_rate: f64,
}

impl Filters {
    /// Runs `stages` in order over `samples` in one output buffer, then scales by `gain`.
    /// Each stage clamps to [-1, 1] like a separate filter pass would, and the gain multiplies the
    /// final stage's clamped `f32` output, the same values as filtering and then scaling.
    pub(super) fn chain(&self, samples: &[f32], stages: &[Stage], gain: f32) -> Vec<f32> {
        let mut out = samples.to_vec();
        for (i, stage) in stages.iter().enumerate() {
            let stage_gain = if i + 1 == stages.len() { gain } else { 1.0 };
            run_biquad_in_place(&mut out, self.coeffs(*stage), stage_gain);
        }
        out
    }

    pub(super) fn coeffs(&self, stage: Stage) -> Coeffs {
        let (cutoff, low_pass) = match stage {
            Lpf(c) => (c, true),
            Hpf(c) => (c, false),
        };
        let omega = 2.0 * PI * (cutoff / self.sample_rate);
        let alpha = omega.sin() / (2.0 * FILTER_Q);
        let cos_w = omega.cos();

        let (b0, b1, b2) = if low_pass {
            ((1.0 - cos_w) / 2.0, 1.0 - cos_w, (1.0 - cos_w) / 2.0)
        } else {
            ((1.0 + cos_w) / 2.0, -(1.0 + cos_w), (1.0 + cos_w) / 2.0)
        };
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w;
        let a2 = 1.0 - alpha;
        (b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0)
    }
}

/// Direct-form I biquad over `samples`, in place; each output is clamped to [-1, 1] and then
/// multiplied by `gain`.
fn run_biquad_in_place(samples: &mut [f32], (b0, b1, b2, a1, a2): Coeffs, gain: f32) {
    let mut x1 = 0.0;
    let mut x2 = 0.0;
    let mut y1 = 0.0;
    let mut y2 = 0.0;

    for s in samples.iter_mut() {
        let x0 = *s as f64;
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        *s = (y0.clamp(-1.0, 1.0) as f32) * gain;

        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
    }
}
