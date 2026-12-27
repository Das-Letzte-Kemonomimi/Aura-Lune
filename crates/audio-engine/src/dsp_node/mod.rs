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

use crate::sync::LockExt;
use dsp_api::{AudioFormat, DspCapabilities, DspEngine, DspError, DspParams};
use gst::prelude::*;
use gst::subclass::prelude::*;
use gstreamer as gst;
use state::{DspNodeState, LATENCY_UNKNOWN, PreparedEngine, engine_to_u8, is_bypass_u8};
use std::sync::atomic::Ordering;
use tracing::info;

impl AuraluneDsp {
    pub fn new(name: Option<&str>) -> Self {
        glib::Object::builder()
            .property("name", name.unwrap_or("auralune_dsp"))
            .build()
    }

    /// Ensures `target_engine` is prepared for the active stream format outside the state lock
    /// before committing `apply` under lock and publishing the active engine atomic.
    fn prepare_and_apply<F>(&self, target_engine: DspEngine, mut apply: F)
    where
        F: FnMut(&mut DspNodeState),
    {
        let imp = self.imp();
        let mut pre_prepared: Option<(AudioFormat, usize, PreparedEngine)> = None;
        loop {
            let mut drop_outside_lock = None;
            let need_prep = {
                let mut state = imp.state.lock_safe();
                if let Some((prep_fmt, prep_blk, prepared)) = pre_prepared.take() {
                    drop_outside_lock = state.install_prepared(prep_fmt, prep_blk, prepared);
                }
                match state.format {
                    Some(format) if !state.is_prepared_for(target_engine, format) => {
                        Some((format, state.block_size, state.params))
                    }
                    _ => {
                        apply(&mut state);
                        None
                    }
                }
            };
            drop(drop_outside_lock);
            let Some((format, block_size, mut prep_params)) = need_prep else {
                break;
            };
            let limits = target_engine.limits();
            prep_params.engine = target_engine;
            prep_params.pitch_semitones = prep_params
                .pitch_semitones
                .clamp(limits.min_pitch_semitones, limits.max_pitch_semitones);
            prep_params.tempo_ratio = prep_params
                .tempo_ratio
                .clamp(limits.min_tempo_ratio, limits.max_tempo_ratio);
            prep_params.rate_ratio = prep_params
                .rate_ratio
                .clamp(dsp_api::MIN_RATE_RATIO, dsp_api::MAX_RATE_RATIO);
            info!(
                "AuraluneDsp: preparing {:?} engine on switch for {} Hz, {} channels (block_size: {})",
                target_engine, format.sample_rate, format.channels, block_size
            );
            let Some(prepared) =
                PreparedEngine::prepare(target_engine, format, block_size, prep_params)
            else {
                let mut state = imp.state.lock_safe();
                apply(&mut state);
                break;
            };
            pre_prepared = Some((format, block_size, prepared));
        }
        self.publish_engine(target_engine);
    }

    pub fn set_params(&self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        let mut res = Ok(());
        self.prepare_and_apply(params.engine, |state| {
            res = state.set_params(params);
        });
        res
    }

    pub fn set_engine(&self, engine: DspEngine) {
        self.prepare_and_apply(engine, |state| {
            state.set_engine(engine);
        });
    }

    /// Changes the block size. Only the active engine is re-prepared outside the state lock;
    /// the others are invalidated and prepared lazily if ever selected.
    pub fn set_block_size(&self, size: usize) {
        let imp = self.imp();
        let clamped = size.clamp(512, 16384);
        let (format, params) = {
            let mut state = imp.state.lock_safe();
            state.block_size = clamped;
            state.invalidate_engines();
            state.publish_latency();
            (state.format, state.params)
        };
        if let Some(format) = format
            && let Some(prepared) = PreparedEngine::prepare(params.engine, format, clamped, params)
        {
            let old = imp
                .state
                .lock_safe()
                .install_prepared(format, clamped, prepared);
            drop(old);
        }
        info!("AuraluneDsp: block_size updated to {} frames", clamped);
    }

    /// The engines that hold a prepared processor, for diagnostics and testing.
    pub fn prepared_engines(&self) -> Vec<DspEngine> {
        let state = self.imp().state.lock_safe();
        DspEngine::TIME_STRETCHERS
            .into_iter()
            .filter(|&engine| state.is_prepared(engine))
            .collect()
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

    pub fn dsp_capabilities(&self) -> DspCapabilities {
        self.dsp_params().engine.capabilities()
    }

    pub fn reset(&self) {
        self.imp().state.lock_safe().reset();
    }

    fn publish_engine(&self, engine: DspEngine) {
        let imp = self.imp();
        let previous = imp.engine.swap(engine_to_u8(engine), Ordering::AcqRel);
        if is_bypass_u8(engine_to_u8(engine)) && !is_bypass_u8(previous) {
            imp.bypass_reset_pending.store(true, Ordering::Release);
        }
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
