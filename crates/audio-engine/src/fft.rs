//! Shared FFT plans for the offline analysers.
//!
//! `rustfft` picks a SIMD implementation at run time. The planner keeps every plan it made, so
//! asking again for the same length only clones an `Arc`.

use crate::sync::LockExt;
use rustfft::num_complex::Complex;
use rustfft::{Fft, FftDirection, FftNum, FftPlanner};
use std::f64::consts::TAU;
use std::sync::{Arc, LazyLock, Mutex};

static PLANNER_F32: LazyLock<Mutex<FftPlanner<f32>>> =
    LazyLock::new(|| Mutex::new(FftPlanner::new()));
static PLANNER_F64: LazyLock<Mutex<FftPlanner<f64>>> =
    LazyLock::new(|| Mutex::new(FftPlanner::new()));

/// A transform of one length with its own work buffers, so running it does not allocate.
pub(crate) struct Transform<T: FftNum> {
    plan: Arc<dyn Fft<T>>,
    scratch: Vec<Complex<T>>,
    /// Input and output of [`Self::run`].
    pub(crate) buffer: Vec<Complex<T>>,
}

impl<T: FftNum> Transform<T> {
    fn new(plan: Arc<dyn Fft<T>>) -> Self {
        let zero = Complex::new(T::zero(), T::zero());
        Self {
            scratch: vec![zero; plan.get_inplace_scratch_len()],
            buffer: vec![zero; plan.len()],
            plan,
        }
    }

    /// Transforms `buffer` in place, without scaling in either direction.
    pub(crate) fn run(&mut self) {
        self.plan
            .process_with_scratch(&mut self.buffer, &mut self.scratch);
    }

    /// Loads real samples multiplied by a window; the rest of the buffer becomes zero.
    pub(crate) fn load_windowed(&mut self, samples: &[f32], window: &[f32])
    where
        T: From<f32>,
    {
        let count = samples.len().min(window.len()).min(self.buffer.len());
        let (used, rest) = self.buffer.split_at_mut(count);
        for ((slot, &s), &w) in used.iter_mut().zip(samples).zip(window) {
            *slot = Complex::new((s * w).into(), T::zero());
        }
        rest.fill(Complex::new(T::zero(), T::zero()));
    }
}

impl Transform<f32> {
    /// Powers of a bin of two real signals that shared one transform: the first as the real part,
    /// the second as the imaginary part.
    pub(crate) fn pair_powers(&self, bin: usize) -> [f32; 2] {
        let spectrum = &self.buffer;
        let mirrored = spectrum[(spectrum.len() - bin) % spectrum.len()].conj();
        [spectrum[bin] + mirrored, spectrum[bin] - mirrored].map(|sum| sum.norm_sqr() / 4.0)
    }
}

/// Hann window for overlapping frames (periodic: it would reach zero again at `len`).
pub(crate) fn hann_window(len: usize) -> Vec<f32> {
    (0..len)
        .map(|i| (0.5 - 0.5 * (TAU * i as f64 / len as f64).cos()) as f32)
        .collect()
}

pub(crate) fn forward_f32(len: usize) -> Transform<f32> {
    Transform::new(PLANNER_F32.lock_safe().plan_fft(len, FftDirection::Forward))
}

pub(crate) fn inverse_f32(len: usize) -> Transform<f32> {
    Transform::new(PLANNER_F32.lock_safe().plan_fft(len, FftDirection::Inverse))
}

pub(crate) fn forward_f64(len: usize) -> Transform<f64> {
    Transform::new(PLANNER_F64.lock_safe().plan_fft(len, FftDirection::Forward))
}

#[cfg(test)]
#[path = "fft_test.rs"]
mod tests;
