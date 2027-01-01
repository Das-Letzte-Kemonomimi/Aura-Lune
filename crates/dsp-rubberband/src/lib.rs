//! DSP adapter for the Rubber Band engine.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod ffi;
mod processor;

pub use processor::RubberBandProcessor;
