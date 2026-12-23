//! GStreamer element subclass wiring, streaming-thread `chain`, and pad event handlers.

use super::state::{
    DspNodeState, LATENCY_UNKNOWN, MAX_BLOCKS_PER_CHAIN, PreparedEngine, Processors, engine_to_u8,
    is_bypass_u8,
};
use crate::rt::{self, RateLimiter};
use crate::sync::LockExt;
use dsp_api::{AudioFormat, AudioProcessor, DspEngine};
use gst::prelude::*;
use gst::subclass::prelude::*;
use gstreamer as gst;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tracing::{info, warn};

/// Highest sample rate the element (and the time-stretching libraries) takes; anything above is
/// resampled before it gets here.
pub const MAX_SAMPLE_RATE: i32 = 192_000;

static PAD_TEMPLATES: LazyLock<Vec<gst::PadTemplate>> = LazyLock::new(|| {
    let caps = gst::Caps::builder("audio/x-raw")
        .field("format", "F32LE")
        .field("rate", gst::IntRange::new(8000, MAX_SAMPLE_RATE))
        .field("channels", gst::IntRange::new(1, 8))
        .field("layout", "interleaved")
        .build();

    let sink_pad_template = gst::PadTemplate::new(
        "sink",
        gst::PadDirection::Sink,
        gst::PadPresence::Always,
        &caps,
    )
    .unwrap();

    let src_pad_template = gst::PadTemplate::new(
        "src",
        gst::PadDirection::Src,
        gst::PadPresence::Always,
        &caps,
    )
    .unwrap();

    vec![sink_pad_template, src_pad_template]
});

static ELEMENT_METADATA: LazyLock<gst::subclass::ElementMetadata> = LazyLock::new(|| {
    gst::subclass::ElementMetadata::new(
        "Auralune DSP Processor",
        "Filter/Effect/Audio",
        "Audio pitch shifter and time stretcher supporting Rubber Band and SoundTouch",
        "Auralune Team",
    )
});

pub struct AuraluneDspImpl {
    sinkpad: gst::Pad,
    srcpad: gst::Pad,
    pub(super) state: Arc<Mutex<DspNodeState>>,
    /// Active engine (for the lock-free Bypass path in `chain`).
    pub(super) engine: Arc<AtomicU8>,
    /// Set when switching to Bypass: `chain` clears the FIFO once under the lock.
    pub(super) bypass_reset_pending: Arc<AtomicBool>,
    /// Written by the state, see `DspNodeState::publish_latency`.
    pub(super) latency_us: Arc<AtomicU64>,
}

#[glib::object_subclass]
impl ObjectSubclass for AuraluneDspImpl {
    const NAME: &'static str = "AuraluneDsp";
    type Type = AuraluneDsp;
    type ParentType = gst::Element;

    fn with_class(klass: &Self::Class) -> Self {
        let templ = klass.pad_template("sink").unwrap();
        let sinkpad = gst::Pad::builder_from_template(&templ).build();

        let templ = klass.pad_template("src").unwrap();
        let srcpad = gst::Pad::builder_from_template(&templ).build();

        let latency_us = Arc::new(AtomicU64::new(LATENCY_UNKNOWN));

        Self {
            sinkpad,
            srcpad,
            state: Arc::new(Mutex::new(DspNodeState::new(Arc::clone(&latency_us)))),
            latency_us,
            engine: Arc::new(AtomicU8::new(engine_to_u8(DspEngine::Bypass))),
            bypass_reset_pending: Arc::new(AtomicBool::new(false)),
        }
    }
}

/// Shared handles passed to the `chain` function and the event handler.
#[derive(Clone)]
struct Shared {
    srcpad: gst::Pad,
    state: Arc<Mutex<DspNodeState>>,
    engine: Arc<AtomicU8>,
    bypass_reset_pending: Arc<AtomicBool>,
}

impl ObjectImpl for AuraluneDspImpl {
    fn constructed(&self) {
        self.parent_constructed();
        let obj = self.obj();
        obj.add_pad(&self.sinkpad).unwrap();
        obj.add_pad(&self.srcpad).unwrap();

        let shared = Shared {
            srcpad: self.srcpad.clone(),
            state: Arc::clone(&self.state),
            engine: Arc::clone(&self.engine),
            bypass_reset_pending: Arc::clone(&self.bypass_reset_pending),
        };

        unsafe {
            let chain_shared = shared.clone();
            self.sinkpad
                .set_chain_function(move |_pad, _parent, buffer| {
                    Self::chain(&chain_shared, buffer)
                });

            let event_shared = shared.clone();
            self.sinkpad
                .set_event_function(move |_pad, _parent, event| {
                    Self::sink_event(&event_shared, event)
                });

            let sinkpad_src_event = self.sinkpad.clone();
            self.srcpad.set_event_function(move |_pad, _parent, event| {
                sinkpad_src_event.push_event(event)
            });

            let srcpad_query = self.srcpad.clone();
            self.sinkpad
                .set_query_function(move |_pad, _parent, query| srcpad_query.peer_query(query));

            let sinkpad_query = self.sinkpad.clone();
            self.srcpad
                .set_query_function(move |_pad, _parent, query| sinkpad_query.peer_query(query));
        }
    }
}

impl GstObjectImpl for AuraluneDspImpl {}

impl ElementImpl for AuraluneDspImpl {
    fn metadata() -> Option<&'static gst::subclass::ElementMetadata> {
        Some(&*ELEMENT_METADATA)
    }

    fn pad_templates() -> &'static [gst::PadTemplate] {
        PAD_TEMPLATES.as_ref()
    }
}

static DSP_ERROR_LOG: RateLimiter = RateLimiter::new();

impl AuraluneDspImpl {
    fn chain(shared: &Shared, buffer: gst::Buffer) -> Result<gst::FlowSuccess, gst::FlowError> {
        // 1. Bypass: clean, bit-perfect passthrough without the lock.
        if is_bypass_u8(shared.engine.load(Ordering::Acquire)) {
            if shared.bypass_reset_pending.swap(false, Ordering::AcqRel) {
                let mut state = shared.state.lock_safe();
                state.fifo.clear();
                state.current_pts = None;
                state.current_offset = 0;
            }
            return shared.srcpad.push(buffer);
        }

        // 2. DSP processing (Rubber Band or SoundTouch)
        let mut blocks: [Option<gst::Buffer>; MAX_BLOCKS_PER_CHAIN] = Default::default();
        // `true`: pass the input buffer on unchanged; it is pushed only after the lock is released.
        let passthrough = 'locked: {
            let mut state = shared.state.lock_safe();
            if state.format.is_none() {
                drop(state);
                return shared.srcpad.push(buffer);
            }

            let Ok(map) = buffer.map_readable() else {
                return Ok(gst::FlowSuccess::Ok);
            };

            let state = &mut *state;
            let engine = state.params.engine;
            let mut out_buffer = std::mem::take(&mut state.out_buffer);
            out_buffer.clear();

            let input: &[f32] = match rt::f32_samples(map.as_slice()) {
                Some(samples) => samples,
                None => {
                    state.unaligned_input.clear();
                    rt::extend_f32_samples(map.as_slice(), &mut state.unaligned_input);
                    &state.unaligned_input
                }
            };

            let status = match engine {
                // Engine-switch window: the atomic flag said "process", but the state is already
                // (or still) Bypass, so pass the buffer on unchanged instead of dropping it.
                DspEngine::Bypass => {
                    drop(map);
                    state.out_buffer = out_buffer;
                    break 'locked true;
                }
                DspEngine::RubberBand => {
                    state.processors.rubberband.process(input, &mut out_buffer)
                }
                DspEngine::SoundTouch => {
                    state.processors.soundtouch.process(input, &mut out_buffer)
                }
            };

            if let Err(err) = status {
                if DSP_ERROR_LOG.should_log(500) {
                    warn!(
                        "DSP processing error ({:?}): {:?} (logged every 500 occurrences)",
                        engine, err
                    );
                }
                drop(map);
                state.out_buffer = out_buffer;
                break 'locked true;
            }

            // Put the produced samples into the elastic FIFO
            state.fifo.extend(out_buffer.iter());
            state.out_buffer = out_buffer;

            // Drain available samples in blocks of up to block_size frames; pushing right away
            // avoids stalling the GStreamer preroll and starving the PipeWire sink.
            let fallback_pts = buffer.pts().map(|p| p.nseconds());
            // Under heavy slow-down (tempo < 1) the processor produces more frames than
            // MAX_BLOCKS_PER_CHAIN · block_size, so grow the block to empty the whole FIFO
            // on every call (otherwise it grows forever: reallocations and growing latency).
            let channels = state.format.map_or(1, |f| (f.channels as usize).max(1));
            let queued_frames = state.fifo.len() / channels;
            let block_size = state
                .block_size
                .max(queued_frames.div_ceil(MAX_BLOCKS_PER_CHAIN));
            for slot in blocks.iter_mut() {
                match state.take_block(block_size, fallback_pts) {
                    Some(b) => *slot = Some(b),
                    None => break,
                }
            }
            false
        };
        if passthrough {
            return shared.srcpad.push(buffer);
        }

        // Push outside the lock: a downstream element may block.
        for block in blocks.into_iter().flatten() {
            shared.srcpad.push(block)?;
        }
        Ok(gst::FlowSuccess::Ok)
    }

    fn sink_event(shared: &Shared, event: gst::Event) -> bool {
        use gst::EventView;
        match event.view() {
            // A new stream also follows a plain stop and replay. The processors were drained at
            // the previous EOS and reject any more audio until they are reset.
            // A stream that follows another without an end of stream is a gapless transition:
            // the processors keep running, so none of the audio they still hold is lost.
            EventView::StreamStart(start) => {
                let joins = shared
                    .srcpad
                    .sticky_event::<gst::event::StreamStart>(0)
                    .is_some_and(|previous| previous.group_id() != start.group_id())
                    && shared.srcpad.sticky_event::<gst::event::Eos>(0).is_none();
                {
                    let mut state = shared.state.lock_safe();
                    if joins {
                        state.joining = true;
                    } else {
                        state.reset();
                    }
                }
                shared.srcpad.push_event(event)
            }
            EventView::FlushStop(..) => {
                shared.state.lock_safe().reset();
                shared.srcpad.push_event(event)
            }
            EventView::Caps(c) => {
                let format = c.caps().structure(0).and_then(|s| {
                    let rate = s.get::<i32>("rate").ok()?;
                    let channels = s.get::<i32>("channels").ok()?;
                    AudioFormat::new(rate as u32, channels as u32).ok()
                });
                if let Some(format) = format {
                    Self::prepare_for_format(shared, format);
                }
                shared.srcpad.push_event(event)
            }
            EventView::Segment(seg) => {
                let rebased = {
                    let mut state = shared.state.lock_safe();
                    let position = match seg.segment().position() {
                        gst::GenericFormattedValue::Time(Some(t)) => t.nseconds(),
                        _ => 0,
                    };
                    state.current_pts = Some(position);
                    state.current_offset = 0;
                    seg.segment()
                        .downcast_ref::<gst::ClockTime>()
                        .and_then(|segment| state.begin_segment(segment))
                };
                match rebased {
                    Some(segment) => shared.srcpad.push_event(
                        gst::event::Segment::builder(&segment)
                            .seqnum(event.seqnum())
                            .build(),
                    ),
                    None => shared.srcpad.push_event(event),
                }
            }
            EventView::Eos(..) => {
                // Drain what is left in the processor (EOS is not a hot path, so a Vec is fine).
                let mut tail = Vec::new();
                {
                    let mut state = shared.state.lock_safe();
                    let state = &mut *state;
                    let mut out_buffer = std::mem::take(&mut state.out_buffer);
                    out_buffer.clear();
                    let _ = match state.params.engine {
                        DspEngine::Bypass => Ok(dsp_api::ProcessStatus::Eos),
                        DspEngine::RubberBand => state.processors.rubberband.drain(&mut out_buffer),
                        DspEngine::SoundTouch => state.processors.soundtouch.drain(&mut out_buffer),
                    };
                    state.fifo.extend(out_buffer.iter());
                    state.out_buffer = out_buffer;
                    while let Some(block) = state.take_block(4096, None) {
                        tail.push(block);
                    }
                }
                for block in tail {
                    let _ = shared.srcpad.push(block);
                }
                shared.srcpad.push_event(event)
            }
            _ => shared.srcpad.push_event(event),
        }
    }

    /// Prepares only the active engine for a new format (`Bypass` prepares neither).
    /// Expensive `prepare` and old processor destructors run outside the state lock.
    fn prepare_for_format(shared: &Shared, format: AudioFormat) {
        let (engine, block_size, params, old_procs) = {
            let mut state = shared.state.lock_safe();
            let format_changed = state.format != Some(format);
            let old_procs = if format_changed {
                state.format = Some(format);
                state.rubberband_prepared = None;
                state.soundtouch_prepared = None;
                Some(std::mem::replace(
                    &mut state.processors,
                    Processors::unprepared(),
                ))
            } else {
                None
            };
            let engine = state.params.engine;
            state.publish_latency();
            if state.is_prepared_for(engine, format) {
                drop(state);
                drop(old_procs);
                return;
            }
            (engine, state.block_size, state.params, old_procs)
        };
        drop(old_procs);

        info!(
            "AuraluneDsp: preparing {:?} engine for {} Hz, {} channels (block_size: {})",
            engine, format.sample_rate, format.channels, block_size
        );
        if let Some(prepared) = PreparedEngine::prepare(engine, format, block_size, params) {
            let old = shared
                .state
                .lock_safe()
                .install_prepared(format, block_size, prepared);
            drop(old);
        }
    }
}

glib::wrapper! {
    pub struct AuraluneDsp(ObjectSubclass<AuraluneDspImpl>) @extends gst::Element, gst::Object;
}
