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
/// Minimum block size passed to the processors in `prepare`.
const MIN_PREPARE_BLOCK: usize = 2048;
/// Assumed maximum input buffer size (frames) when reserving memory.
const TYPICAL_INPUT_FRAMES: usize = 4096;
/// The slowest tempo of both engines is 0.15×, so output can be ~6.7× longer than input.
const MAX_STRETCH_FACTOR: usize = 7;
/// Published latency while no processor can report one.
pub(super) const LATENCY_UNKNOWN: u64 = u64::MAX;

pub(super) fn engine_to_u8(engine: DspEngine) -> u8 {
    match engine {
        DspEngine::Bypass => 0,
        DspEngine::RubberBand => 1,
        DspEngine::SoundTouch => 2,
    }
}

pub(super) fn is_bypass_u8(value: u8) -> bool {
    value == engine_to_u8(DspEngine::Bypass)
}

/// Single prepared engine created outside `DspNodeState` lock and swapped in atomically.
pub(super) enum PreparedEngine {
    RubberBand(RubberBandProcessor),
    SoundTouch(SoundTouchProcessor),
}

/// Prepares `processor`; `None` when that fails, so the engine counts as unprepared and is tried
/// again on the next parameter or format change.
fn prepared<P: AudioProcessor>(
    mut processor: P,
    format: AudioFormat,
    max_block_frames: usize,
    params: DspParams,
) -> Option<P> {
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
        let prep_block = block_size.max(MIN_PREPARE_BLOCK);
        match engine {
            DspEngine::Bypass => None,
            DspEngine::RubberBand => {
                prepared(RubberBandProcessor::new(), format, prep_block, params)
                    .map(Self::RubberBand)
            }
            DspEngine::SoundTouch => {
                prepared(SoundTouchProcessor::new(), format, prep_block, params)
                    .map(Self::SoundTouch)
            }
        }
    }
}

/// Processors held by `DspNodeState`. Only prepared engines allocate DSP state/buffers.
pub(super) struct Processors {
    pub(super) rubberband: RubberBandProcessor,
    pub(super) soundtouch: SoundTouchProcessor,
}

impl Processors {
    pub(super) fn unprepared() -> Self {
        Self {
            rubberband: RubberBandProcessor::new(),
            soundtouch: SoundTouchProcessor::new(),
        }
    }
}

pub(super) struct DspNodeState {
    pub(super) params: DspParams,
    pub(super) format: Option<AudioFormat>,
    pub(super) rubberband_prepared: Option<(AudioFormat, usize)>,
    pub(super) soundtouch_prepared: Option<(AudioFormat, usize)>,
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
            rubberband_prepared: None,
            soundtouch_prepared: None,
            processors: Processors::unprepared(),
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
                let frames = match engine {
                    DspEngine::Bypass => return Some(0),
                    DspEngine::RubberBand => self.processors.rubberband.latency_frames(),
                    DspEngine::SoundTouch => self.processors.soundtouch.latency_frames(),
                };
                // Both libraries delay the audio, so zero means the processor failed to prepare.
                (frames > 0).then(|| frames as u64 * 1_000_000 / u64::from(format.sample_rate))
            });
        self.latency_us
            .store(micros.unwrap_or(LATENCY_UNKNOWN), Ordering::Relaxed);
    }

    fn prep_spec(format: AudioFormat, block_size: usize) -> (AudioFormat, usize) {
        (format, block_size.max(MIN_PREPARE_BLOCK))
    }

    pub(super) fn is_prepared_for(&self, engine: DspEngine, format: AudioFormat) -> bool {
        let spec = Self::prep_spec(format, self.block_size);
        match engine {
            DspEngine::Bypass => true,
            DspEngine::RubberBand => self.rubberband_prepared == Some(spec),
            DspEngine::SoundTouch => self.soundtouch_prepared == Some(spec),
        }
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
    /// Returns the displaced processor (or the unused input if `format`/`block_size` changed) so
    /// its destructor runs outside the lock.
    pub(super) fn install_prepared(
        &mut self,
        format: AudioFormat,
        block_size: usize,
        prepared: PreparedEngine,
    ) -> PreparedEngine {
        if self.format != Some(format) || self.block_size != block_size {
            return prepared;
        }
        let spec = Self::prep_spec(format, block_size);
        let old = match prepared {
            PreparedEngine::RubberBand(mut rb) => {
                // Parameters may have changed while the processor was prepared outside the lock.
                let _ = rb.set_params(self.params);
                self.rubberband_prepared = Some(spec);
                PreparedEngine::RubberBand(std::mem::replace(&mut self.processors.rubberband, rb))
            }
            PreparedEngine::SoundTouch(mut st) => {
                let _ = st.set_params(self.params);
                self.soundtouch_prepared = Some(spec);
                PreparedEngine::SoundTouch(std::mem::replace(&mut self.processors.soundtouch, st))
            }
        };
        self.reserve_processing_buffers(format);
        self.publish_latency();
        old
    }

    /// Hands the parameters to the selected engine only: they are checked against its limits, which
    /// the other one may not share. That one gets them when it is selected.
    fn apply_params_to_engine(&mut self) {
        let _ = match self.params.engine {
            DspEngine::RubberBand if self.rubberband_prepared.is_some() => {
                self.processors.rubberband.set_params(self.params)
            }
            DspEngine::SoundTouch if self.soundtouch_prepared.is_some() => {
                self.processors.soundtouch.set_params(self.params)
            }
            _ => Ok(()),
        };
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
        self.params.engine = engine;
        if old_engine != engine {
            self.apply_params_to_engine();
            self.on_engine_changed(old_engine, engine);
        }
        self.publish_latency();
    }

    /// On an engine change reset both processors, clear the FIFO so samples from the old
    /// engine don't mix with the new one, and drop any stale PTS anchor (e.g. from Bypass
    /// passthrough) so `take_block` re-anchors to the next incoming buffer's PTS.
    fn on_engine_changed(&mut self, old_engine: DspEngine, engine: DspEngine) {
        let _ = self.processors.rubberband.reset();
        let _ = self.processors.soundtouch.reset();
        self.fifo.clear();
        self.current_pts = None;
        self.current_offset = 0;
        debug!(
            "AuraluneDsp: engine changed {:?} -> {:?}, resetting buffers",
            old_engine, engine
        );
    }

    pub(super) fn reset(&mut self) {
        let _ = self.processors.rubberband.reset();
        let _ = self.processors.soundtouch.reset();
        self.fifo.clear();
        self.current_pts = None;
        self.current_offset = 0;
        self.joining = false;
        self.output_end_ns = None;
    }

    /// Takes the segment of the input. After a gapless join with an engine running, returns a
    /// replacement that starts where the processed output really ended: `concat` counts input
    /// time, which differs from output time whenever the tempo or rate is not 1.
    pub(super) fn begin_segment(
        &mut self,
        segment: &gst::FormattedSegment<gst::ClockTime>,
    ) -> Option<gst::FormattedSegment<gst::ClockTime>> {
        let nanos = |time: Option<gst::ClockTime>| time.map_or(0, |t| t.nseconds());
        let joining = std::mem::take(&mut self.joining);
        let rebased = match (&self.segment, self.output_end_ns) {
            (Some(previous), Some(end)) if joining && self.params.engine != DspEngine::Bypass => {
                let ended_at = nanos(previous.base()) + end.saturating_sub(nanos(previous.start()));
                let mut next = segment.clone();
                next.set_base(gst::ClockTime::from_nseconds(ended_at));
                next.set_stop(gst::ClockTime::NONE);
                Some(next)
            }
            _ => None,
        };
        self.segment = Some(rebased.clone().unwrap_or_else(|| segment.clone()));
        self.output_end_ns = None;
        rebased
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
        let frame_pts_ns = base_pts + (cur_offset * 1_000_000_000) / sample_rate;
        let next_pts_ns = base_pts + (next_offset * 1_000_000_000) / sample_rate;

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
