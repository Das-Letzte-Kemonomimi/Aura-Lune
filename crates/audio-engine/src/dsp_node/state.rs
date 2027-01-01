//! Internal state, FIFO management, and processor preparation for `AuraluneDsp`.

use crate::rt;
use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams};
use dsp_rubberband::RubberBandProcessor;
use dsp_soundtouch::SoundTouchProcessor;
use gstreamer as gst;
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tracing::{debug, info, warn};

/// Maximum number of output blocks pushed from one `chain` call.
/// The rest stays in the FIFO for the next call (or the drain at EOS).
const MAX_BLOCKS_PER_CHAIN: usize = 16;
/// Block size (frames) for what is left at the end of a stream.
const DRAIN_BLOCK_FRAMES: usize = 4096;
/// Minimum block size passed to the processors in `prepare`.
const MIN_PREPARE_BLOCK: usize = 2048;
/// Assumed maximum input buffer size (frames) when reserving memory.
const TYPICAL_INPUT_FRAMES: usize = 4096;
/// The slowest tempo of any engine is 0.15×, so output can be ~6.7× longer than input.
const MAX_STRETCH_FACTOR: usize = 7;
/// Published latency while no processor can report one.
pub(super) const LATENCY_UNKNOWN: u64 = u64::MAX;

pub(super) fn engine_to_u8(engine: DspEngine) -> u8 {
    match engine {
        DspEngine::Bypass => 0,
        DspEngine::RubberBand => 1,
        DspEngine::SoundTouch => 2,
        DspEngine::RubberBandR3 => 3,
    }
}

pub(super) fn is_bypass_u8(value: u8) -> bool {
    value == engine_to_u8(DspEngine::Bypass)
}

/// The processor of `engine`; `Bypass` has none.
pub(crate) fn new_processor(engine: DspEngine) -> Option<Box<dyn AudioProcessor>> {
    match engine {
        DspEngine::Bypass => None,
        DspEngine::RubberBand => Some(Box::new(RubberBandProcessor::new())),
        DspEngine::RubberBandR3 => Some(Box::new(RubberBandProcessor::finer())),
        DspEngine::SoundTouch => Some(Box::new(SoundTouchProcessor::new())),
    }
}

/// A processor prepared for one engine, format and block size. Created outside the `DspNodeState`
/// lock and swapped in under it.
pub(super) struct PreparedEngine {
    engine: DspEngine,
    format: AudioFormat,
    max_block_frames: usize,
    processor: Box<dyn AudioProcessor>,
}

impl PreparedEngine {
    /// Creates and prepares only `engine` for `(format, block_size)`. `None` for `Bypass` and when
    /// preparing fails, so the engine is tried again on the next parameter or format change.
    /// Expensive: call without holding the `DspNodeState` lock.
    pub(super) fn prepare(
        params: DspParams,
        format: AudioFormat,
        block_size: usize,
    ) -> Option<Self> {
        let processor = new_processor(params.engine)?;
        info!(
            "AuraluneDsp: preparing {} for {} Hz, {} channels (block_size: {block_size})",
            params.engine, format.sample_rate, format.channels
        );
        Self::with_processor(processor, params, format, block_size)
    }

    fn with_processor(
        mut processor: Box<dyn AudioProcessor>,
        params: DspParams,
        format: AudioFormat,
        block_size: usize,
    ) -> Option<Self> {
        let max_block_frames = block_size.max(MIN_PREPARE_BLOCK);
        if let Err(e) = processor.prepare(format, max_block_frames) {
            warn!("{} prepare failed: {e:?}", processor.name());
            return None;
        }
        let _ = processor.set_params(params);
        Some(Self {
            engine: params.engine,
            format,
            max_block_frames,
            processor,
        })
    }

    pub(super) fn fits(&self, engine: DspEngine, format: AudioFormat, block_size: usize) -> bool {
        self.engine == engine
            && self.format == format
            && self.max_block_frames == block_size.max(MIN_PREPARE_BLOCK)
    }
}

/// The processor of the selected engine; `None` in `Bypass` and when it failed to prepare.
fn processor_of(
    prepared: &mut Option<PreparedEngine>,
    engine: DspEngine,
) -> Option<&mut (dyn AudioProcessor + 'static)> {
    let prepared = prepared.as_mut()?;
    (prepared.engine == engine).then(|| prepared.processor.as_mut())
}

pub(super) struct DspNodeState {
    pub(super) params: DspParams,
    pub(super) format: Option<AudioFormat>,
    /// The last engine that processed. It stays during `Bypass`, ready to be switched on again.
    prepared: Option<PreparedEngine>,
    fifo: VecDeque<f32>,
    out_buffer: Vec<f32>,
    /// Copy of the input when the GStreamer buffer is not `f32`-aligned (rare).
    unaligned_input: Vec<f32>,
    current_pts: Option<u64>,
    current_offset: u64,
    pub(super) block_size: usize,
    /// The new input stream follows the previous one without a break (a gapless transition).
    pub(super) joining: bool,
    /// The segment sent downstream and the timestamp where the processed output ends in it.
    segment: Option<gst::FormattedSegment<gst::ClockTime>>,
    output_end_ns: Option<u64>,
    /// Latency of the active processor in microseconds, read without the state lock.
    latency_us: Arc<AtomicU64>,
}

impl DspNodeState {
    pub(super) fn new(latency_us: Arc<AtomicU64>) -> Self {
        Self {
            latency_us,
            params: DspParams::default(),
            format: None,
            prepared: None,
            fifo: VecDeque::new(),
            out_buffer: Vec::new(),
            unaligned_input: Vec::new(),
            current_pts: None,
            current_offset: 0,
            block_size: 2048,
            joining: false,
            segment: None,
            output_end_ns: None,
        }
    }

    /// Publishes the active processor's latency. Call after anything that may change it.
    pub(super) fn publish_latency(&self) {
        let micros = match (self.format, &self.prepared) {
            (Some(_), _) if self.params.engine == DspEngine::Bypass => Some(0),
            (Some(format), Some(prepared)) if self.is_ready(format) => {
                let frames = prepared.processor.latency_frames() as u64;
                // Every engine delays the audio, so zero means the processor failed to prepare.
                (frames > 0).then(|| frames * 1_000_000 / u64::from(format.sample_rate))
            }
            _ => None,
        };
        self.latency_us
            .store(micros.unwrap_or(LATENCY_UNKNOWN), Ordering::Relaxed);
    }

    /// Whether the selected engine can process `format`. `Bypass` always can.
    fn is_ready(&self, format: AudioFormat) -> bool {
        self.can_switch_to(self.params.engine, format)
    }

    fn can_switch_to(&self, engine: DspEngine, format: AudioFormat) -> bool {
        engine == DspEngine::Bypass
            || self
                .prepared
                .as_ref()
                .is_some_and(|prepared| prepared.fits(engine, format, self.block_size))
    }

    /// The format and block size that `engine` must be prepared for before it can take over.
    pub(super) fn missing_preparation(&self, engine: DspEngine) -> Option<(AudioFormat, usize)> {
        let format = self.format?;
        (!self.can_switch_to(engine, format)).then_some((format, self.block_size))
    }

    pub(super) fn prepared_engine(&self) -> Option<DspEngine> {
        self.prepared.as_ref().map(|prepared| prepared.engine)
    }

    fn reserve_processing_buffers(&mut self, format: AudioFormat) {
        let max_in = TYPICAL_INPUT_FRAMES.max(self.block_size) * format.channels as usize;
        let max_out = max_in * MAX_STRETCH_FACTOR;
        self.unaligned_input.clear();
        self.unaligned_input.reserve(max_in);
        self.out_buffer.clear();
        self.out_buffer.reserve(max_out);
        self.fifo
            .reserve((2 * max_out).saturating_sub(self.fifo.len()));
    }

    /// Takes a new stream format and returns the processor of the old one, whose destructor must
    /// run outside the lock.
    pub(super) fn set_format(&mut self, format: AudioFormat) -> Option<PreparedEngine> {
        if self.format == Some(format) {
            return None;
        }
        self.format = Some(format);
        self.prepared.take()
    }

    /// Swaps in a processor prepared outside the lock and reserves buffers for it.
    /// Returns the displaced processor, or the new one if the engine, format or block size changed
    /// meanwhile, so its destructor runs outside the lock.
    pub(super) fn install_prepared(
        &mut self,
        mut prepared: PreparedEngine,
    ) -> Option<PreparedEngine> {
        let Some(format) = self.format else {
            return Some(prepared);
        };
        if !prepared.fits(self.params.engine, format, self.block_size) {
            return Some(prepared);
        }
        // Parameters may have changed while the processor was prepared outside the lock.
        let _ = prepared.processor.set_params(self.params);
        let old = self.prepared.replace(prepared);
        self.reserve_processing_buffers(format);
        self.publish_latency();
        old
    }

    /// Takes over parameters that were validated before.
    pub(super) fn set_params(&mut self, params: DspParams) {
        let old = std::mem::replace(&mut self.params, params);
        if let Some(processor) = processor_of(&mut self.prepared, params.engine) {
            let _ = processor.set_params(params);
        }

        if old.engine != params.engine {
            // Samples of the old engine must not mix with the new one. A stale PTS anchor (e.g. from
            // Bypass passthrough) goes too, so `take_block` anchors to the next buffer's PTS.
            self.restart_output();
            debug!(
                "AuraluneDsp: engine changed {} -> {}, resetting buffers",
                old.engine, params.engine
            );
        } else if !old.same_sound(&params) {
            // When speed (tempo/rate) or pitch changes, immediately trim the samples left in the
            // FIFO that were produced with the old parameters. This avoids added latency
            // and "drifting" sound before the new value settles.
            let channels = self.format.map_or(2, |f| f.channels as usize);
            self.fifo.truncate(512 * channels);
        }
        self.publish_latency();
    }

    /// Drops everything processed so far; the next block starts a new timeline.
    fn restart_output(&mut self) {
        if let Some(prepared) = &mut self.prepared {
            let _ = prepared.processor.reset();
        }
        self.clear_output();
    }

    /// Forgets the output that waits in the FIFO and its time base.
    pub(super) fn clear_output(&mut self) {
        self.fifo.clear();
        self.start_timeline(None);
    }

    /// The next block starts at `pts`, or at that of the next input buffer.
    pub(super) fn start_timeline(&mut self, pts: Option<u64>) {
        self.current_pts = pts;
        self.current_offset = 0;
    }

    pub(super) fn reset(&mut self) {
        self.restart_output();
        self.joining = false;
        self.output_end_ns = None;
    }

    /// Runs the selected engine over one input buffer and collects the output in the FIFO.
    /// `Ok(false)` when there is no processor for it.
    pub(super) fn process(&mut self, bytes: &[u8]) -> Result<bool, DspError> {
        let Some(processor) = processor_of(&mut self.prepared, self.params.engine) else {
            return Ok(false);
        };
        let input = rt::f32_samples_or_copy(bytes, &mut self.unaligned_input);
        self.out_buffer.clear();
        processor.process(input, &mut self.out_buffer)?;
        self.fifo.extend(&self.out_buffer);
        Ok(true)
    }

    /// Takes the processed audio in at most `MAX_BLOCKS_PER_CHAIN` blocks.
    pub(super) fn take_blocks(
        &mut self,
        fallback_pts: Option<u64>,
    ) -> [Option<gst::Buffer>; MAX_BLOCKS_PER_CHAIN] {
        // Under heavy slow-down (tempo < 1) the processor produces more frames than
        // MAX_BLOCKS_PER_CHAIN · block_size, so grow the block to empty the whole FIFO
        // on every call (otherwise it grows forever: reallocations and growing latency).
        let channels = self.format.map_or(1, |f| f.channels as usize);
        let queued_frames = self.fifo.len() / channels;
        let block_size = self
            .block_size
            .max(queued_frames.div_ceil(MAX_BLOCKS_PER_CHAIN));
        std::array::from_fn(|_| self.take_block(block_size, fallback_pts))
    }

    /// Everything the active processor and the FIFO still hold, for the end of a stream.
    /// Allocates: only for events that end a stream, never for each buffer.
    pub(super) fn drain_blocks(&mut self) -> Vec<gst::Buffer> {
        self.out_buffer.clear();
        if let Some(processor) = processor_of(&mut self.prepared, self.params.engine) {
            let _ = processor.drain(&mut self.out_buffer);
        }
        self.fifo.extend(&self.out_buffer);
        std::iter::from_fn(|| self.take_block(DRAIN_BLOCK_FRAMES, None)).collect()
    }

    /// Takes the segment of the input and returns the one to send on, `None` to keep it.
    ///
    /// The output has no stop: MP4 and Opus state where their audio ends, and slowed audio runs
    /// past that, like a slowed A-B export, whose input ends at B. This holds in Bypass too, because an engine may be switched on later in the same
    /// segment. The decoder has already cut its output to the stop.
    ///
    /// After a gapless join with an engine running, the output starts where the processed audio
    /// really ended: `concat` counts input time, which differs from output time whenever the tempo
    /// or rate is not 1.
    pub(super) fn begin_segment(
        &mut self,
        segment: &gst::FormattedSegment<gst::ClockTime>,
    ) -> Option<gst::FormattedSegment<gst::ClockTime>> {
        let nanos = |time: Option<gst::ClockTime>| time.map_or(0, gstreamer::ClockTime::nseconds);
        let joining = std::mem::take(&mut self.joining);
        let mut next = segment.clone();
        next.set_stop(gst::ClockTime::NONE);
        if let (Some(previous), Some(end)) = (&self.segment, self.output_end_ns)
            && joining
            && self.params.engine != DspEngine::Bypass
        {
            let ended_at = nanos(previous.base()) + end.saturating_sub(nanos(previous.start()));
            next.set_base(gst::ClockTime::from_nseconds(ended_at));
        }
        self.output_end_ns = None;
        let is_changed = next.stop() != segment.stop() || next.base() != segment.base();
        self.segment = Some(next.clone());
        is_changed.then_some(next)
    }

    /// Pops up to `max_frames` frames from the FIFO as one `gst::Buffer` with correct PTS/offsets.
    /// `fallback_pts` (the input buffer's PTS) sets the time base after a reset.
    fn take_block(&mut self, max_frames: usize, fallback_pts: Option<u64>) -> Option<gst::Buffer> {
        let fmt = self.format?;
        let channels = fmt.channels as usize;
        let sample_rate = fmt.sample_rate as u64;

        let frames = (self.fifo.len() / channels).min(max_frames);
        if frames == 0 {
            return None;
        }
        let samples = frames * channels;

        let cur_offset = self.current_offset;
        let next_offset = cur_offset + frames as u64;

        let base_pts = self.current_pts.or(fallback_pts).unwrap_or(0);
        let offset_to_ns = |offset: u64| -> u64 {
            ((u128::from(offset) * 1_000_000_000) / u128::from(sample_rate))
                .min(u128::from(u64::MAX)) as u64
        };
        let frame_pts_ns = base_pts.saturating_add(offset_to_ns(cur_offset));
        let next_pts_ns = base_pts.saturating_add(offset_to_ns(next_offset));

        let mut out = gst::Buffer::with_size(samples * size_of::<f32>()).ok()?;
        {
            let out_mut = out.get_mut()?;
            {
                let mut map = out_mut.map_writable().ok()?;
                let (front, back) = self.fifo.as_slices();
                let from_front = front.len().min(samples);
                // Copied as bytes, so the alignment of the buffer does not matter.
                let (head, tail) = map
                    .as_mut_slice()
                    .split_at_mut(from_front * size_of::<f32>());
                head.copy_from_slice(bytemuck::cast_slice(&front[..from_front]));
                tail.copy_from_slice(bytemuck::cast_slice(&back[..samples - from_front]));
                self.fifo.drain(..samples);
            }
            out_mut.set_pts(gst::ClockTime::from_nseconds(frame_pts_ns));
            out_mut.set_duration(gst::ClockTime::from_nseconds(
                next_pts_ns.saturating_sub(frame_pts_ns),
            ));
            out_mut.set_offset(cur_offset);
            out_mut.set_offset_end(next_offset);
            // The first block after a flush seek, a new segment or an engine switch starts a
            // new timeline. Buffers built here do not inherit the decoder's DISCONT flag, and
            // downstream `spectrum` resyncs its timestamps only on it: without the flag it keeps
            // counting from before the seek, its frames fall outside the segment and the
            // visualiser freezes while Rubber Band / SoundTouch is active.
            if cur_offset == 0 {
                out_mut.set_flags(gst::BufferFlags::DISCONT);
            }
        }

        self.current_pts = Some(base_pts);
        self.current_offset = next_offset;
        self.output_end_ns = Some(next_pts_ns);
        Some(out)
    }
}

#[cfg(test)]
#[path = "state_test.rs"]
mod tests;
