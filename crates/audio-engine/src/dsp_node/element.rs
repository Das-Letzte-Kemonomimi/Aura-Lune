//! GStreamer element subclass wiring, streaming-thread `chain`, and pad event handlers.

use super::state::{DspNodeState, LATENCY_UNKNOWN, PreparedEngine, engine_to_u8, is_bypass_u8};
use crate::rt::RateLimiter;
use crate::sync::LockExt;
use dsp_api::{AudioFormat, DspEngine};
use gst::prelude::*;
use gst::subclass::prelude::*;
use gstreamer as gst;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tracing::warn;

/// Highest sample rate the element (and the time-stretching libraries) takes; anything above is
/// resampled before it gets here.
pub const MAX_SAMPLE_RATE: i32 = 192_000;

#[expect(
    clippy::unwrap_used,
    reason = "a template from fixed, valid caps and names is always created"
)]
static PAD_TEMPLATES: LazyLock<[gst::PadTemplate; 2]> = LazyLock::new(|| {
    let caps = gst::Caps::builder("audio/x-raw")
        .field("format", "F32LE")
        .field("rate", gst::IntRange::new(8000, MAX_SAMPLE_RATE))
        .field("channels", gst::IntRange::new(1, 8))
        .field("layout", "interleaved")
        .build();
    [
        ("sink", gst::PadDirection::Sink),
        ("src", gst::PadDirection::Src),
    ]
    .map(|(name, direction)| {
        gst::PadTemplate::new(name, direction, gst::PadPresence::Always, &caps).unwrap()
    })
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
    pub(super) state: Mutex<DspNodeState>,
    /// Active engine (for the lock-free Bypass path in `chain`).
    pub(super) engine: AtomicU8,
    /// Set when switching to Bypass: `chain` clears the FIFO once under the lock.
    pub(super) bypass_reset_pending: AtomicBool,
    /// Written by the state, see `DspNodeState::publish_latency`.
    pub(super) latency_us: Arc<AtomicU64>,
}

#[glib::object_subclass]
impl ObjectSubclass for AuraluneDspImpl {
    const NAME: &'static str = "AuraluneDsp";
    type Type = AuraluneDsp;
    type ParentType = gst::Element;

    fn with_class(_klass: &Self::Class) -> Self {
        let [sink_template, src_template] = &*PAD_TEMPLATES;
        let sinkpad = gst::Pad::builder_from_template(sink_template)
            .chain_function(|_, parent, buffer| {
                Self::catch_panic_pad_function(
                    parent,
                    || Err(gst::FlowError::Error),
                    |imp| imp.chain(buffer),
                )
            })
            .event_function(|_, parent, event| {
                Self::catch_panic_pad_function(parent, || false, |imp| imp.sink_event(event))
            })
            .query_function(|_, parent, query| {
                Self::catch_panic_pad_function(parent, || false, |imp| imp.srcpad.peer_query(query))
            })
            .build();
        let srcpad = gst::Pad::builder_from_template(src_template)
            .event_function(|_, parent, event| {
                Self::catch_panic_pad_function(
                    parent,
                    || false,
                    |imp| imp.sinkpad.push_event(event),
                )
            })
            .query_function(|_, parent, query| {
                Self::catch_panic_pad_function(
                    parent,
                    || false,
                    |imp| imp.sinkpad.peer_query(query),
                )
            })
            .build();

        let latency_us = Arc::new(AtomicU64::new(LATENCY_UNKNOWN));
        Self {
            sinkpad,
            srcpad,
            state: Mutex::new(DspNodeState::new(Arc::clone(&latency_us))),
            latency_us,
            engine: AtomicU8::new(engine_to_u8(DspEngine::Bypass)),
            bypass_reset_pending: AtomicBool::new(false),
        }
    }
}

impl ObjectImpl for AuraluneDspImpl {
    #[expect(
        clippy::unwrap_used,
        reason = "a new element has no pad of either name yet"
    )]
    fn constructed(&self) {
        self.parent_constructed();
        let obj = self.obj();
        obj.add_pad(&self.sinkpad).unwrap();
        obj.add_pad(&self.srcpad).unwrap();
    }
}

impl GstObjectImpl for AuraluneDspImpl {}

impl ElementImpl for AuraluneDspImpl {
    fn metadata() -> Option<&'static gst::subclass::ElementMetadata> {
        Some(&*ELEMENT_METADATA)
    }

    fn pad_templates() -> &'static [gst::PadTemplate] {
        &*PAD_TEMPLATES
    }
}

static DSP_ERROR_LOG: RateLimiter = RateLimiter::new();

impl AuraluneDspImpl {
    fn chain(&self, buffer: gst::Buffer) -> Result<gst::FlowSuccess, gst::FlowError> {
        // 1. Bypass: clean, bit-perfect passthrough without the lock.
        if is_bypass_u8(self.engine.load(Ordering::Acquire)) {
            if self.bypass_reset_pending.swap(false, Ordering::AcqRel) {
                self.state.lock_safe().clear_output();
            }
            return self.srcpad.push(buffer);
        }

        // 2. DSP processing (Rubber Band or SoundTouch)
        let blocks = {
            let Ok(map) = buffer.map_readable() else {
                return Ok(gst::FlowSuccess::Ok);
            };
            let mut state = self.state.lock_safe();
            match state.process(map.as_slice()) {
                // Pushing right away avoids stalling the GStreamer preroll and starving the
                // PipeWire sink.
                Ok(true) => Some(state.take_blocks(buffer.pts().map(gst::ClockTime::nseconds))),
                // No processor: the atomic flag said "process", but the state is already (or still)
                // Bypass, or the engine failed to prepare. Pass the buffer on instead of dropping it.
                Ok(false) => None,
                Err(err) => {
                    if DSP_ERROR_LOG.should_log(500) {
                        warn!("DSP processing error: {err} (logged every 500 occurrences)");
                    }
                    None
                }
            }
        };

        // Push outside the lock: a downstream element may block.
        let Some(blocks) = blocks else {
            return self.srcpad.push(buffer);
        };
        for block in blocks.into_iter().flatten() {
            self.srcpad.push(block)?;
        }
        Ok(gst::FlowSuccess::Ok)
    }

    fn sink_event(&self, event: gst::Event) -> bool {
        use gst::EventView;
        match event.view() {
            // A new stream also follows a plain stop and replay. The processors were drained at
            // the previous EOS and reject any more audio until they are reset.
            // A stream that follows another without an end of stream is a gapless transition:
            // the processors keep running, so none of the audio they still hold is lost.
            EventView::StreamStart(start) => {
                let joins = self
                    .srcpad
                    .sticky_event::<gst::event::StreamStart>(0)
                    .is_some_and(|previous| previous.group_id() != start.group_id())
                    && self.srcpad.sticky_event::<gst::event::Eos>(0).is_none();
                let mut state = self.state.lock_safe();
                if joins {
                    state.joining = true;
                } else {
                    state.reset();
                }
            }
            EventView::FlushStop(..) => self.state.lock_safe().reset(),
            EventView::Caps(c) => {
                let format = c.caps().structure(0).and_then(|s| {
                    let rate = s.get::<i32>("rate").ok()?;
                    let channels = s.get::<i32>("channels").ok()?;
                    AudioFormat::new(rate as u32, channels as u32).ok()
                });
                if let Some(format) = format {
                    self.finish_joined_track(format);
                    self.change_format(format);
                }
            }
            EventView::Segment(seg) => {
                let segment = seg.segment().downcast_ref::<gst::ClockTime>();
                let replacement = {
                    let mut state = self.state.lock_safe();
                    let position = segment.and_then(gst::FormattedSegment::position);
                    state.start_timeline(Some(position.map_or(0, gst::ClockTime::nseconds)));
                    segment.and_then(|segment| state.begin_segment(segment))
                };
                if let Some(segment) = replacement {
                    return self.srcpad.push_event(
                        gst::event::Segment::builder(&segment)
                            .seqnum(event.seqnum())
                            .build(),
                    );
                }
            }
            EventView::Eos(..) => self.push_tail(),
            _ => {}
        }
        self.srcpad.push_event(event)
    }

    /// Sends on what the processor and the FIFO still hold (not a hot path, so a Vec is fine).
    fn push_tail(&self) {
        let tail = self.state.lock_safe().drain_blocks();
        for block in tail {
            let _ = self.srcpad.push(block);
        }
    }

    /// A track that joins with another format gets new processors. The old ones still hold the end
    /// of the track before it, which goes out first, in its own format.
    fn finish_joined_track(&self, format: AudioFormat) {
        let state = self.state.lock_safe();
        if !state.joining || state.format.is_none_or(|old| old == format) {
            return;
        }
        drop(state);
        self.push_tail();
    }

    /// Takes a new format and prepares the selected engine for it.
    fn change_format(&self, format: AudioFormat) {
        let old = {
            let mut state = self.state.lock_safe();
            let old = state.set_format(format);
            state.publish_latency();
            old
        };
        drop(old);
        self.prepare_selected_engine();
    }

    /// Prepares only the selected engine, when it does not fit the format and block size
    /// (`Bypass` prepares none). Expensive `prepare` and old processor destructors run outside the
    /// state lock.
    pub(super) fn prepare_selected_engine(&self) {
        let (params, missing) = {
            let state = self.state.lock_safe();
            (state.params, state.missing_preparation(state.params.engine))
        };
        if let Some((format, block_size)) = missing
            && let Some(prepared) = PreparedEngine::prepare(params, format, block_size)
        {
            let old = self.state.lock_safe().install_prepared(prepared);
            drop(old);
        }
    }
}

glib::wrapper! {
    pub struct AuraluneDsp(ObjectSubclass<AuraluneDspImpl>) @extends gst::Element, gst::Object;
}
