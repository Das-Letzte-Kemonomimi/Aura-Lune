//! DSP adapter for the SoundTouch engine.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod ffi;
mod processor;

pub use processor::SoundTouchProcessor;
