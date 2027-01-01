//! Custom GStreamer element for the Auralune DSP engines (Bypass, Rubber Band, SoundTouch).
//!
//! ## Real-time safety (`crates/AGENTS.md`, "Real-Time Audio Safety")
//! `chain` runs on the GStreamer streaming thread:
//! - **Bypass** (bit-perfect mode, the common case) never takes the lock: the engine is read
//!   from an atomic and the buffer is passed on unchanged.
//! - **Processing** holds the state lock only while one buffer is processed. The control
//!   thread never holds it during expensive work: new processors are
//!   prepared (`prepare`) outside the lock and only swapped in under it.
//! - No Rust heap allocation in steady state: the FIFO and output buffers have
//!   reserved capacity, and output blocks are collected in an array on the stack.
//!   (`gst::Buffer` memory comes from the GStreamer allocator meant for streaming threads.)
//! - The format (rate, channels) comes from the Caps event, not a per-buffer query.
//! - Byte-to-`f32` casts are checked (`crate::rt`); DSP errors are logged with a rate limit.

mod element;
mod state;

pub use element::{AuraluneDsp, MAX_SAMPLE_RATE};

pub(crate) use state::new_processor;

use crate::sync::LockExt;
use dsp_api::{AudioFormat, DspEngine, DspError, DspParams};
use gst::prelude::*;
use gst::subclass::prelude::*;
use gstreamer as gst;
use state::{LATENCY_UNKNOWN, PreparedEngine, engine_to_u8, is_bypass_u8};
use std::sync::atomic::Ordering;

impl AuraluneDsp {
    pub fn new(name: Option<&str>) -> Self {
        glib::Object::builder()
            .property("name", name.unwrap_or("auralune_dsp"))
            .build()
    }

    /// Takes over `params`. A newly selected engine is prepared for the stream format outside the
    /// state lock first, and installed in the same step as the parameters.
    pub fn set_params(&self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        let imp = self.imp();
        let mut prepared: Option<PreparedEngine> = None;
        loop {
            let mut state = imp.state.lock_safe();
            let missing = state.missing_preparation(params.engine);
            if let Some((format, block_size)) = missing
                && !prepared
                    .as_ref()
                    .is_some_and(|p| p.fits(params.engine, format, block_size))
            {
                drop(state);
                prepared = PreparedEngine::prepare(params, format, block_size);
                if prepared.is_some() {
                    continue;
                }
                state = imp.state.lock_safe();
            }
            state.set_params(params);
            let old = prepared.and_then(|prepared| state.install_prepared(prepared));
            drop(state);
            drop(old);
            break;
        }
        let previous = imp
            .engine
            .swap(engine_to_u8(params.engine), Ordering::AcqRel);
        if params.engine == DspEngine::Bypass && !is_bypass_u8(previous) {
            imp.bypass_reset_pending.store(true, Ordering::Release);
        }
        Ok(())
    }

    /// Changes the block size and prepares the selected engine again when it needs that.
    pub fn set_block_size(&self, size: usize) {
        let imp = self.imp();
        {
            let mut state = imp.state.lock_safe();
            state.block_size = size.clamp(512, 16384);
            state.publish_latency();
        }
        imp.prepare_selected_engine();
    }

    /// The engine that holds a prepared processor, for diagnostics and testing.
    pub fn prepared_engine(&self) -> Option<DspEngine> {
        self.imp().state.lock_safe().prepared_engine()
    }

    pub fn block_size(&self) -> usize {
        self.imp().state.lock_safe().block_size
    }

    /// Delay the DSP engine adds: zero in Bypass, `None` until a processor exists. Lock-free.
    pub fn latency_ms(&self) -> Option<f64> {
        let imp = self.imp();
        if is_bypass_u8(imp.engine.load(Ordering::Acquire)) {
            return Some(0.0);
        }
        let micros = imp.latency_us.load(Ordering::Relaxed);
        (micros != LATENCY_UNKNOWN).then(|| micros as f64 / 1000.0)
    }

    /// Returns the last negotiated stream format `(sample_rate, channels)` if caps arrived.
    pub fn stream_format(&self) -> Option<AudioFormat> {
        self.imp().state.lock_safe().format
    }

    pub fn dsp_params(&self) -> DspParams {
        self.imp().state.lock_safe().params
    }

    pub fn reset(&self) {
        self.imp().state.lock_safe().reset();
    }
}

pub fn register_dsp_element() -> Result<(), glib::BoolError> {
    gst::Element::register(
        None,
        "auralune_dsp",
        gst::Rank::NONE,
        AuraluneDsp::static_type(),
    )
}
