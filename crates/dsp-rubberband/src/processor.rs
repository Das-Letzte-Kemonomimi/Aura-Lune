//! AudioProcessor implementation for the Rubber Band library.

use crate::ffi::*;
use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams};
use std::os::raw::c_int;
use tracing::debug;

/// Frames passed to the library at a time.
const PROCESS_FRAMES: usize = 1024;
/// Frames pulled from the library at a time. More ready output takes another round, so the
/// channel buffers never grow on the streaming thread.
const RETRIEVE_FRAMES: usize = 8192;

/// DSP processor based on Rubber Band.
pub struct RubberBandProcessor {
    /// `DspEngine::RubberBand` (R2) or `DspEngine::RubberBandR3`.
    engine: DspEngine,
    params: DspParams,
    /// `None` until `prepare`.
    stretcher: Option<Stretcher>,
}

impl RubberBandProcessor {
    /// The faster engine (R2).
    pub fn new() -> Self {
        Self::with_engine(DspEngine::RubberBand)
    }

    /// The finer engine (R3): better sound for much more CPU.
    pub fn finer() -> Self {
        Self::with_engine(DspEngine::RubberBandR3)
    }

    fn with_engine(engine: DspEngine) -> Self {
        Self {
            engine,
            params: DspParams {
                engine,
                ..Default::default()
            },
            stretcher: None,
        }
    }

    fn error(&self, message: String) -> DspError {
        DspError::Internal {
            engine: self.engine.as_str(),
            message,
        }
    }

    /// The library options and the engine version they must result in.
    fn options(&self) -> (c_int, c_int) {
        if self.engine == DspEngine::RubberBandR3 {
            // - ENGINE_FINER: the R3 engine; the transient and detector options do not apply to it
            // - PITCH_HIGH_CONSISTENCY: no breaks while the pitch slider moves. R3 cannot change
            //   this later.
            // - WINDOW_STANDARD: its full multi-resolution processing
            let options = RUBBERBAND_OPTION_PROCESS_REALTIME
                | RUBBERBAND_OPTION_ENGINE_FINER
                | RUBBERBAND_OPTION_PITCH_HIGH_CONSISTENCY
                | RUBBERBAND_OPTION_WINDOW_STANDARD;
            return (options, 3);
        }
        // - REALTIME + ENGINE_FASTER: efficient real-time engine (R2) with low CPU overhead
        // - PITCH_HIGH_QUALITY: highest pitch processing quality
        // - TRANSIENTS_CRISP + DETECTOR_COMPOUND: precise preservation of percussive transients
        // - WINDOW_STANDARD: balanced time-frequency window
        let options = RUBBERBAND_OPTION_PROCESS_REALTIME
            | RUBBERBAND_OPTION_ENGINE_FASTER
            | RUBBERBAND_OPTION_PITCH_HIGH_QUALITY
            | RUBBERBAND_OPTION_TRANSIENTS_CRISP
            | RUBBERBAND_OPTION_DETECTOR_COMPOUND
            | RUBBERBAND_OPTION_WINDOW_STANDARD;
        (options, 2)
    }
}

impl Default for RubberBandProcessor {
    fn default() -> Self {
        Self::new()
    }
}

/// The time ratio (output length per input length) and the pitch scale for the library.
fn ratios(params: &DspParams) -> (f64, f64) {
    (
        1.0 / (params.tempo_ratio * params.rate_ratio),
        params.pitch_scale() * params.rate_ratio,
    )
}

/// An instance of the library and the channel buffers it reads from and writes to.
struct Stretcher {
    /// Never null.
    state: RubberBandState,
    inputs: Vec<Vec<f32>>,
    input_ptrs: Vec<*const f32>,
    outputs: Vec<Vec<f32>>,
    output_ptrs: Vec<*mut f32>,
}

// `state` points to a C++ instance that only this value owns and that Drop frees. The other
// pointers lead into its own buffers.
unsafe impl Send for Stretcher {}

impl Drop for Stretcher {
    fn drop(&mut self) {
        unsafe { rubberband_delete(self.state) };
    }
}

impl Stretcher {
    fn new(state: RubberBandState, channels: usize) -> Self {
        Self {
            state,
            inputs: vec![vec![0.0; PROCESS_FRAMES]; channels],
            input_ptrs: vec![std::ptr::null(); channels],
            outputs: vec![vec![0.0; RETRIEVE_FRAMES]; channels],
            output_ptrs: vec![std::ptr::null_mut(); channels],
        }
    }

    /// Passes the first `frames` of the input buffers to the library.
    fn process(&mut self, frames: usize, is_final: bool) {
        for (ptr, channel) in self.input_ptrs.iter_mut().zip(&self.inputs) {
            *ptr = channel.as_ptr();
        }
        let inputs = self.input_ptrs.as_ptr();
        unsafe { rubberband_process(self.state, inputs, frames as u32, is_final.into()) };
    }

    /// Pulls every ready frame from the library and appends it (interleaved) to `output`, whose
    /// capacity the caller reserves.
    fn retrieve_available(&mut self, output: &mut Vec<f32>) {
        for (ptr, channel) in self.output_ptrs.iter_mut().zip(&mut self.outputs) {
            *ptr = channel.as_mut_ptr();
        }
        loop {
            // Negative once the final block is fully retrieved.
            let available = unsafe { rubberband_available(self.state) };
            let wanted = available.clamp(0, RETRIEVE_FRAMES as c_int) as u32;
            if wanted == 0 {
                return;
            }
            // Every channel buffer holds RETRIEVE_FRAMES samples.
            let retrieved =
                unsafe { rubberband_retrieve(self.state, self.output_ptrs.as_ptr(), wanted) };
            if retrieved == 0 {
                return;
            }
            let start = output.len();
            output.resize(start + retrieved as usize * self.outputs.len(), 0.0);
            interleave(&self.outputs, &mut output[start..]);
        }
    }
}

/// Writes the first samples of every channel to `frames`, one frame after the other.
fn interleave(channels: &[Vec<f32>], frames: &mut [f32]) {
    if let [left, right] = channels {
        let samples = left.iter().zip(right);
        for (frame, (&l, &r)) in frames.as_chunks_mut::<2>().0.iter_mut().zip(samples) {
            *frame = [l, r];
        }
        return;
    }
    for (c, channel) in channels.iter().enumerate() {
        for (frame, &sample) in frames.chunks_exact_mut(channels.len()).zip(channel) {
            frame[c] = sample;
        }
    }
}

/// The inverse of [`interleave`]: fills the start of every channel.
fn deinterleave(frames: &[f32], channels: &mut [Vec<f32>]) {
    if let [left, right] = channels {
        let samples = left.iter_mut().zip(right);
        for (frame, (l, r)) in frames.as_chunks::<2>().0.iter().zip(samples) {
            [*l, *r] = *frame;
        }
        return;
    }
    let count = channels.len();
    for (c, channel) in channels.iter_mut().enumerate() {
        for (frame, sample) in frames.chunks_exact(count).zip(channel) {
            *sample = frame[c];
        }
    }
}

impl AudioProcessor for RubberBandProcessor {
    fn name(&self) -> &'static str {
        self.engine.as_str()
    }

    fn prepare(&mut self, format: AudioFormat, max_block_frames: usize) -> Result<(), DspError> {
        self.stretcher = None;

        let AudioFormat {
            sample_rate,
            channels,
        } = format;
        let (mut options, expected_version) = self.options();
        if channels > 1 {
            options |= RUBBERBAND_OPTION_CHANNELS_TOGETHER;
        }
        let (time_ratio, pitch_scale) = ratios(&self.params);
        let state =
            unsafe { rubberband_new(sample_rate, channels, options, time_ratio, pitch_scale) };
        if state.is_null() {
            return Err(self.error("rubberband_new returned a NULL pointer".to_string()));
        }
        let stretcher = Stretcher::new(state, channels as usize);

        // The library ignores options it does not know, so an old one would silently play R2.
        let version = unsafe { rubberband_get_engine_version(state) };
        if version != expected_version {
            return Err(self.error(format!(
                "the library runs engine R{version}, not R{expected_version}"
            )));
        }

        let max_process_size = max_block_frames.max(8192) as u32;
        unsafe { rubberband_set_max_process_size(state, max_process_size) };
        self.stretcher = Some(stretcher);

        debug!(
            "Initialised {} for {sample_rate} Hz, {channels} channels (max_process_size={max_process_size})",
            self.name(),
        );
        Ok(())
    }

    fn set_params(&mut self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        self.params = params;

        if let Some(Stretcher { state, .. }) = self.stretcher {
            let (time_ratio, pitch_scale) = ratios(&params);
            unsafe {
                rubberband_set_pitch_scale(state, pitch_scale);
                rubberband_set_time_ratio(state, time_ratio);
            }
        }
        Ok(())
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<(), DspError> {
        let Some(stretcher) = &mut self.stretcher else {
            return Err(self.error("Processor not prepared (call prepare)".into()));
        };
        let channels = stretcher.inputs.len();
        for chunk in input.chunks(PROCESS_FRAMES * channels) {
            deinterleave(chunk, &mut stretcher.inputs);
            stretcher.process(chunk.len() / channels, false);
            stretcher.retrieve_available(output);
        }
        Ok(())
    }

    fn latency_frames(&self) -> usize {
        self.stretcher
            .as_ref()
            .map_or(0, |s| unsafe { rubberband_get_latency(s.state) as usize })
    }

    fn reset(&mut self) -> Result<(), DspError> {
        if let Some(stretcher) = &self.stretcher {
            unsafe { rubberband_reset(stretcher.state) };
        }
        Ok(())
    }

    fn drain(&mut self, output: &mut Vec<f32>) -> Result<(), DspError> {
        if let Some(stretcher) = &mut self.stretcher {
            stretcher.process(0, true);
            stretcher.retrieve_available(output);
        }
        Ok(())
    }
}
