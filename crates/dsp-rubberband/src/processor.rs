//! AudioProcessor implementation for the Rubber Band library.

use crate::ffi::*;
use dsp_api::{
    AudioFormat, AudioProcessor, DspEngine, DspError, DspParams, ProcessStatus,
    semitones_to_pitch_ratio,
};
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
    state: Option<RubberBandState>,
    format: Option<AudioFormat>,
    params: DspParams,
    in_channels: Vec<Vec<f32>>,
    in_ptrs: Vec<*const f32>,
    out_channels: Vec<Vec<f32>>,
    out_ptrs: Vec<*mut f32>,
}

// RubberBandState points to a C++ instance owned solely by this processor.
// rubberband_delete frees it in the Drop destructor.
unsafe impl Send for RubberBandProcessor {}

impl Default for RubberBandProcessor {
    fn default() -> Self {
        Self::new()
    }
}

impl RubberBandProcessor {
    /// Pulls every ready frame from the library and appends it (interleaved) to
    /// `output`, whose capacity the caller reserves. Returns the number of frames pulled.
    fn retrieve_available(
        &mut self,
        state: RubberBandState,
        channels: usize,
        output: &mut Vec<f32>,
    ) -> usize {
        let mut total = 0;
        for (ptr, ch) in self
            .out_ptrs
            .iter_mut()
            .zip(&mut self.out_channels[..channels])
        {
            *ptr = ch.as_mut_ptr();
        }
        loop {
            let available = unsafe { rubberband_available(state) };
            if available <= 0 {
                break;
            }
            let wanted = (available as usize).min(RETRIEVE_FRAMES);
            // `prepare` gives every channel buffer RETRIEVE_FRAMES samples.
            let retrieved = unsafe {
                rubberband_retrieve(state, self.out_ptrs.as_ptr(), wanted as u32) as usize
            };
            if retrieved == 0 {
                break;
            }

            total += retrieved;
            let start = output.len();
            output.resize(start + retrieved * channels, 0.0);
            interleave(&self.out_channels[..channels], &mut output[start..]);
        }
        total
    }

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
            state: None,
            format: None,
            params: DspParams {
                engine,
                ..Default::default()
            },
            in_channels: Vec::new(),
            in_ptrs: Vec::new(),
            out_channels: Vec::new(),
            out_ptrs: Vec::new(),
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

impl Drop for RubberBandProcessor {
    fn drop(&mut self) {
        if let Some(state) = self.state.take() {
            unsafe {
                rubberband_delete(state);
            }
        }
    }
}

impl AudioProcessor for RubberBandProcessor {
    fn name(&self) -> &'static str {
        self.engine.as_str()
    }

    fn prepare(&mut self, format: AudioFormat, max_block_frames: usize) -> Result<(), DspError> {
        if let Some(old) = self.state.take() {
            unsafe {
                rubberband_delete(old);
            }
        }

        let channels = format.channels as usize;
        let sample_rate = format.sample_rate;

        let (mut options, expected_version) = self.options();
        if channels > 1 {
            options |= RUBBERBAND_OPTION_CHANNELS_TOGETHER;
        }
        let initial_pitch = self.params.pitch_scale() * self.params.rate_ratio;
        let initial_time_ratio = 1.0 / (self.params.tempo_ratio * self.params.rate_ratio);

        let state = unsafe {
            rubberband_new(
                sample_rate,
                channels as u32,
                options,
                initial_time_ratio,
                initial_pitch,
            )
        };

        if state.is_null() {
            return Err(DspError::Internal {
                engine: self.name(),
                message: "rubberband_new returned a NULL pointer".to_string(),
            });
        }
        self.state = Some(state);

        // The library ignores options it does not know, so an old one would silently play R2.
        let version = unsafe { rubberband_get_engine_version(state) };
        if version != expected_version {
            return Err(DspError::Internal {
                engine: self.name(),
                message: format!("the library runs engine R{version}, not R{expected_version}"),
            });
        }
        self.format = Some(format);

        let safe_block = max_block_frames.max(8192);
        unsafe {
            rubberband_set_max_process_size(state, safe_block as u32);
        }

        self.in_channels = vec![vec![0.0f32; PROCESS_FRAMES]; channels];
        self.in_ptrs = vec![std::ptr::null(); channels];
        self.out_channels = vec![vec![0.0f32; RETRIEVE_FRAMES]; channels];
        self.out_ptrs = vec![std::ptr::null_mut(); channels];

        debug!(
            "Initialised {} for {} Hz, {} channels (max_process_size={})",
            self.name(),
            sample_rate,
            channels,
            safe_block
        );
        Ok(())
    }

    fn set_params(&mut self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        self.params = params;

        if let Some(state) = self.state {
            let pitch_scale = semitones_to_pitch_ratio(params.pitch_semitones) * params.rate_ratio;
            let time_ratio = 1.0 / (params.tempo_ratio * params.rate_ratio);

            unsafe {
                rubberband_set_pitch_scale(state, pitch_scale);
                rubberband_set_time_ratio(state, time_ratio);
            }
        }
        Ok(())
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        let state = self.state.ok_or_else(|| DspError::Internal {
            engine: self.engine.as_str(),
            message: "Processor not prepared (call prepare)".into(),
        })?;

        let format = self
            .format
            .ok_or_else(|| DspError::FormatError("No prepared format".into()))?;
        let channels = format.channels as usize;

        if input.is_empty() {
            return Ok(ProcessStatus::Buffering);
        }

        let chunk_size_samples = PROCESS_FRAMES * channels;
        let mut total_retrieved = 0;

        for chunk in input.chunks(chunk_size_samples) {
            let cur_frames = chunk.len() / channels;

            // 1. De-interleave into the channel buffers
            deinterleave(chunk, &mut self.in_channels[..channels]);
            for (ptr, ch) in self.in_ptrs.iter_mut().zip(&self.in_channels[..channels]) {
                *ptr = ch.as_ptr();
            }

            // 2. Process in the Rubber Band library
            unsafe {
                rubberband_process(state, self.in_ptrs.as_ptr(), cur_frames as u32, 0);
            }

            // 3. Pull all available processed frames
            total_retrieved += self.retrieve_available(state, channels, output);
        }

        if total_retrieved > 0 {
            Ok(ProcessStatus::Ok)
        } else {
            Ok(ProcessStatus::Buffering)
        }
    }

    fn latency_frames(&self) -> usize {
        if let Some(state) = self.state {
            unsafe { rubberband_get_latency(state) as usize }
        } else {
            0
        }
    }

    fn reset(&mut self) -> Result<(), DspError> {
        if let Some(state) = self.state {
            unsafe {
                rubberband_reset(state);
            }
        }
        Ok(())
    }

    fn drain(&mut self, output: &mut Vec<f32>) -> Result<ProcessStatus, DspError> {
        let state = match self.state {
            Some(s) => s,
            None => return Ok(ProcessStatus::Eos),
        };
        let format = match self.format {
            Some(f) => f,
            None => return Ok(ProcessStatus::Eos),
        };
        let channels = format.channels as usize;

        // Pass the final signal (final = 1) with valid channel buffer pointers
        for (ptr, ch) in self.in_ptrs.iter_mut().zip(&self.in_channels[..channels]) {
            *ptr = ch.as_ptr();
        }
        unsafe {
            rubberband_process(state, self.in_ptrs.as_ptr(), 0, 1);
        }

        if self.retrieve_available(state, channels, output) > 0 {
            Ok(ProcessStatus::Ok)
        } else {
            Ok(ProcessStatus::Eos)
        }
    }
}
