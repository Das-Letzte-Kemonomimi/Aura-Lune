//! Internal state, FIFO management, and processor preparation for `AuraluneDsp`.

use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams};
use dsp_rubberband::RubberBandProcessor;
use dsp_soundtouch::SoundTouchProcessor;
use gstreamer as gst;
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tracing::{debug, warn};

/// Maximum number of output blocks pushed from one `chain` call.
/// The rest stays in the FIFO for the next call (or the drain at EOS).
pub(super) const MAX_BLOCKS_PER_CHAIN: usize = 16;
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

/// One slot per `engine_to_u8` value; the one of `Bypass` stays empty.
const ENGINE_SLOTS: usize = 4;

fn slot(engine: DspEngine) -> usize {
    usize::from(engine_to_u8(engine))
}

pub(super) fn is_bypass_u8(value: u8) -> bool {
    value == engine_to_u8(DspEngine::Bypass)
}

/// Single prepared engine created outside `DspNodeState` lock and swapped in atomically.
pub(super) struct PreparedEngine {
    engine: DspEngine,
    processor: Box<dyn AudioProcessor>,
}

/// Prepares `processor`; `None` when that fails, so the engine counts as unprepared and is tried
/// again on the next parameter or format change.
fn prepared(
    mut processor: Box<dyn AudioProcessor>,
    format: AudioFormat,
    max_block_frames: usize,
    params: DspParams,
) -> Option<Box<dyn AudioProcessor>> {
    if let Err(e) = processor.prepare(format, max_block_frames) {
        warn!("{} prepare failed: {e:?}", processor.name());
        return None;
    }
    let _ = processor.set_params(params);
    Some(processor)
}

impl PreparedEngine {
    /// Creates and prepares only `engine` for `(format, block_size)`.
    /// Expensive: call without holding the `DspNodeState` lock.
    pub(super) fn prepare(
        engine: DspEngine,
        format: AudioFormat,
        block_size: usize,
        params: DspParams,
    ) -> Option<Self> {
        let processor: Box<dyn AudioProcessor> = match engine {
            DspEngine::Bypass => return None,
            DspEngine::RubberBand => Box::new(RubberBandProcessor::new()),
            DspEngine::RubberBandR3 => Box::new(RubberBandProcessor::finer()),
            DspEngine::SoundTouch => Box::new(SoundTouchProcessor::new()),
        };
        let prep_block = block_size.max(MIN_PREPARE_BLOCK);
        let processor = prepared(processor, format, prep_block, params)?;
        Some(Self { engine, processor })
    }
}

/// The engines prepared so far. The others hold no processor, so they take no memory.
#[derive(Default)]
pub(super) struct Processors([Option<Box<dyn AudioProcessor>>; ENGINE_SLOTS]);

impl Processors {
    /// `None` for `Bypass` and for an engine that was never prepared.
    pub(super) fn get_mut(&mut self, engine: DspEngine) -> Option<&mut dyn AudioProcessor> {
        match &mut self.0[slot(engine)] {
            Some(processor) => Some(processor.as_mut()),
            None => None,
        }
    }

    fn latency_frames(&self, engine: DspEngine) -> usize {
        self.0[slot(engine)]
            .as_ref()
            .map_or(0, |processor| processor.latency_frames())
    }

    fn reset(&mut self) {
        for processor in self.0.iter_mut().flatten() {
            let _ = processor.reset();
        }
    }
}

pub(super) struct DspNodeState {
    pub(super) params: DspParams,
    pub(super) format: Option<AudioFormat>,
    /// Format and block size each processor was prepared for; `None` when it must be prepared.
    prepared_for: [Option<(AudioFormat, usize)>; ENGINE_SLOTS],
    pub(super) processors: Processors,
    pub(super) fifo: VecDeque<f32>,
    pub(super) out_buffer: Vec<f32>,
    /// Copy of the input when the GStreamer buffer is not `f32`-aligned (rare).
    pub(super) unaligned_input: Vec<f32>,
    pub(super) current_pts: Option<u64>,
    pub(super) current_offset: u64,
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
            prepared_for: [None; ENGINE_SLOTS],
            processors: Processors::default(),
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
        let engine = self.params.engine;
        let micros = self
            .format
            .filter(|&format| self.is_prepared_for(engine, format))
            .and_then(|format| {
                if engine == DspEngine::Bypass {
                    return Some(0);
                }
                let frames = self.processors.latency_frames(engine);
                // Every engine delays the audio, so zero means the processor failed to prepare.
                (frames > 0).then(|| frames as u64 * 1_000_000 / u64::from(format.sample_rate))
            });
        self.latency_us
            .store(micros.unwrap_or(LATENCY_UNKNOWN), Ordering::Relaxed);
    }

    fn prep_spec(format: AudioFormat, block_size: usize) -> (AudioFormat, usize) {
        (format, block_size.max(MIN_PREPARE_BLOCK))
    }

    pub(super) fn is_prepared_for(&self, engine: DspEngine, format: AudioFormat) -> bool {
        engine == DspEngine::Bypass
            || self.prepared_for[slot(engine)] == Some(Self::prep_spec(format, self.block_size))
    }

    pub(super) fn is_prepared(&self, engine: DspEngine) -> bool {
        self.prepared_for[slot(engine)].is_some()
    }

    /// Makes every engine prepare again before its next use.
    pub(super) fn invalidate_engines(&mut self) {
        self.prepared_for = [None; ENGINE_SLOTS];
    }

    fn reserve_processing_buffers(&mut self, format: AudioFormat) {
        let max_in = TYPICAL_INPUT_FRAMES.max(self.block_size) * format.channels as usize;
        self.unaligned_input.clear();
        self.unaligned_input.reserve(max_in);
        let max_out = max_in * MAX_STRETCH_FACTOR;
        if self.out_buffer.capacity() < max_out {
            self.out_buffer
                .reserve(max_out.saturating_sub(self.out_buffer.len()));
        }
        let fifo_target = 2 * max_out;
        if self.fifo.capacity() < fifo_target {
            self.fifo
                .reserve(fifo_target.saturating_sub(self.fifo.len()));
        }
    }

    /// Swaps in a single processor prepared outside the lock and reserves buffers for active processing.
    /// Returns the displaced processor, if any (or the unused input if `format`/`block_size`
    /// changed) so its destructor runs outside the lock.
    pub(super) fn install_prepared(
        &mut self,
        format: AudioFormat,
        block_size: usize,
        prepared: PreparedEngine,
    ) -> Option<Box<dyn AudioProcessor>> {
        let PreparedEngine {
            engine,
            mut processor,
        } = prepared;
        if self.format != Some(format) || self.block_size != block_size {
            return Some(processor);
        }
        // Parameters may have changed while the processor was prepared outside the lock.
        let _ = processor.set_params(self.params);
        self.prepared_for[slot(engine)] = Some(Self::prep_spec(format, block_size));
        let old = self.processors.0[slot(engine)].replace(processor);
        self.reserve_processing_buffers(format);
        self.publish_latency();
        old
    }

    /// Hands the parameters to the selected engine only: they are checked against its limits, which
    /// the others may not share. Those get them when they are selected.
    fn apply_params_to_engine(&mut self) {
        let engine = self.params.engine;
        if self.is_prepared(engine)
            && let Some(processor) = self.processors.get_mut(engine)
        {
            let _ = processor.set_params(self.params);
        }
    }

    pub(super) fn set_params(&mut self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        let old_params = self.params;
        self.params = params;
        self.apply_params_to_engine();

        if old_params.engine != params.engine {
            self.on_engine_changed(old_params.engine, params.engine);
        }

        // When speed (tempo/rate) or pitch changes, immediately trim the samples left in the
        // FIFO that were produced with the old parameters. This avoids added latency
        // and "drifting" sound before the new value settles.
        let params_changed = (old_params.rate_ratio - params.rate_ratio).abs() > 1e-4
            || (old_params.tempo_ratio - params.tempo_ratio).abs() > 1e-4
            || (old_params.pitch_semitones - params.pitch_semitones).abs() > 1e-4;

        if params_changed {
            let channels = self.format.map(|f| f.channels as usize).unwrap_or(2);
            let max_keep = 512 * channels;
            if self.fifo.len() > max_keep {
                self.fifo.truncate(max_keep);
            }
        }

        self.publish_latency();
        Ok(())
    }

    pub(super) fn set_engine(&mut self, engine: DspEngine) {
        let old_engine = self.params.engine;
        let limits = engine.limits();
        self.params.engine = engine;
        self.params.pitch_semitones = self
            .params
            .pitch_semitones
            .clamp(limits.min_pitch_semitones, limits.max_pitch_semitones);
        self.params.tempo_ratio = self
            .params
            .tempo_ratio
            .clamp(limits.min_tempo_ratio, limits.max_tempo_ratio);
        self.params.rate_ratio = self
            .params
            .rate_ratio
            .clamp(dsp_api::MIN_RATE_RATIO, dsp_api::MAX_RATE_RATIO);
        if old_engine != engine {
            self.apply_params_to_engine();
            self.on_engine_changed(old_engine, engine);
        }
        self.publish_latency();
    }

    /// On an engine change reset every processor, clear the FIFO so samples from the old
    /// engine don't mix with the new one, and drop any stale PTS anchor (e.g. from Bypass
    /// passthrough) so `take_block` re-anchors to the next incoming buffer's PTS.
    fn on_engine_changed(&mut self, old_engine: DspEngine, engine: DspEngine) {
        self.processors.reset();
        self.fifo.clear();
        self.current_pts = None;
        self.current_offset = 0;
        debug!(
            "AuraluneDsp: engine changed {:?} -> {:?}, resetting buffers",
            old_engine, engine
        );
    }

    pub(super) fn reset(&mut self) {
        self.processors.reset();
        self.fifo.clear();
        self.current_pts = None;
        self.current_offset = 0;
        self.joining = false;
        self.output_end_ns = None;
    }

    /// Everything the active processor and the FIFO still hold, for the end of a stream.
    /// Allocates: only for events that end a stream, never for each buffer.
    pub(super) fn drain_blocks(&mut self) -> Vec<gst::Buffer> {
        let mut out_buffer = std::mem::take(&mut self.out_buffer);
        out_buffer.clear();
        if let Some(processor) = self.processors.get_mut(self.params.engine) {
            let _ = processor.drain(&mut out_buffer);
        }
        self.fifo.extend(out_buffer.iter());
        self.out_buffer = out_buffer;
        std::iter::from_fn(|| self.take_block(DRAIN_BLOCK_FRAMES, None)).collect()
    }

    /// Takes the segment of the input and returns the one to send on, `None` to keep it.
    ///
    /// The output has no stop: MP4 and Opus state where their audio ends, and slowed audio runs
    /// past that. This holds in Bypass too, because an engine may be switched on later in the same
    /// segment. The decoder has already cut its output to the stop.
    ///
    /// After a gapless join with an engine running, the output starts where the processed audio
    /// really ended: `concat` counts input time, which differs from output time whenever the tempo
    /// or rate is not 1.
    pub(super) fn begin_segment(
        &mut self,
        segment: &gst::FormattedSegment<gst::ClockTime>,
    ) -> Option<gst::FormattedSegment<gst::ClockTime>> {
        let nanos = |time: Option<gst::ClockTime>| time.map_or(0, |t| t.nseconds());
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
    pub(super) fn take_block(
        &mut self,
        max_frames: usize,
        fallback_pts: Option<u64>,
    ) -> Option<gst::Buffer> {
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

        if self.current_pts.is_none() {
            self.current_pts = Some(base_pts);
        }
        self.current_offset = next_offset;
        self.output_end_ns = Some(next_pts_ns);
        Some(out)
    }
}

#[cfg(test)]
#[path = "state_test.rs"]
mod tests;
