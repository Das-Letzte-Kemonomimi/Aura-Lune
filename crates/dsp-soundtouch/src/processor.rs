//! AudioProcessor implementation for the SoundTouch library.

use crate::ffi::*;
use dsp_api::{AudioFormat, AudioProcessor, DspEngine, DspError, DspParams};
use tracing::debug;

/// DSP processor based on SoundTouch.
pub struct SoundTouchProcessor {
    params: DspParams,
    /// `None` until `prepare`.
    stretcher: Option<Stretcher>,
}

impl SoundTouchProcessor {
    pub fn new() -> Self {
        Self {
            params: DspParams {
                engine: DspEngine::SoundTouch,
                ..Default::default()
            },
            stretcher: None,
        }
    }
}

impl Default for SoundTouchProcessor {
    fn default() -> Self {
        Self::new()
    }
}

fn error(message: &str) -> DspError {
    DspError::Internal {
        engine: DspEngine::SoundTouch.as_str(),
        message: message.to_string(),
    }
}

/// An instance of the library and the buffer it writes to.
struct Stretcher {
    /// Never null.
    handle: SoundTouchHandle,
    channels: usize,
    out_buffer: Vec<f32>,
}

// The handle points to a C++ instance that only this value owns and that Drop frees.
unsafe impl Send for Stretcher {}

impl Drop for Stretcher {
    fn drop(&mut self) {
        unsafe { soundtouch_destroy(self.handle) };
    }
}

impl Stretcher {
    fn new(format: AudioFormat, max_block_frames: usize) -> Result<Self, DspError> {
        let handle = unsafe { soundtouch_create() };
        if handle.is_null() {
            return Err(error("Failed to create a SoundTouch instance"));
        }

        unsafe {
            soundtouch_set_sample_rate(handle, format.sample_rate);
            soundtouch_set_channels(handle, format.channels);

            // Enable the pitch transposer's anti-aliasing filter
            soundtouch_set_setting(handle, SETTING_USE_AA_FILTER, 1);
            // The maximum AA filter length (128 taps) greatly reduces hiss and artefacts
            soundtouch_set_setting(handle, SETTING_AA_FILTER_LENGTH, 128);
            // Disable quickseek in favour of the precise sample correlation algorithm
            soundtouch_set_setting(handle, SETTING_USE_QUICKSEEK, 0);
        }

        let channels = format.channels as usize;
        Ok(Self {
            handle,
            channels,
            out_buffer: vec![0.0; max_block_frames.max(1024) * channels * 4],
        })
    }

    fn set_params(&self, params: &DspParams) {
        // (sequence, seek window, overlap) in ms, adapted to the tempo for polyphonic music
        let (sequence, seek_window, overlap) = if params.tempo_ratio < 0.75 {
            // A longer sequence and a steadier seek window remove wave jitter and metallic flutter
            (75, 25, 14)
        } else {
            // Standard SoundTouch characteristics for music (0 = automatic)
            (0, 0, 8)
        };
        unsafe {
            soundtouch_set_rate(self.handle, params.rate_ratio);
            soundtouch_set_tempo(self.handle, params.tempo_ratio);
            soundtouch_set_pitch(self.handle, params.pitch_scale());
            soundtouch_set_setting(self.handle, SETTING_SEQUENCE_MS, sequence);
            soundtouch_set_setting(self.handle, SETTING_SEEKWINDOW_MS, seek_window);
            soundtouch_set_setting(self.handle, SETTING_OVERLAP_MS, overlap);
        }
    }

    /// Appends everything the library has ready to `output`.
    fn retrieve_available(&mut self, output: &mut Vec<f32>) {
        let max_frames = (self.out_buffer.len() / self.channels) as u32;
        loop {
            let received = unsafe {
                soundtouch_receive_samples(self.handle, self.out_buffer.as_mut_ptr(), max_frames)
            } as usize;
            if received == 0 {
                return;
            }
            output.extend_from_slice(&self.out_buffer[..received * self.channels]);
        }
    }
}

impl AudioProcessor for SoundTouchProcessor {
    fn name(&self) -> &'static str {
        DspEngine::SoundTouch.as_str()
    }

    fn prepare(&mut self, format: AudioFormat, max_block_frames: usize) -> Result<(), DspError> {
        self.stretcher = None;
        let stretcher = Stretcher::new(format, max_block_frames)?;
        stretcher.set_params(&self.params);
        self.stretcher = Some(stretcher);
        debug!(
            "Initialised SoundTouchProcessor for {} Hz, {} channels (AA 128-tap, exact seek)",
            format.sample_rate, format.channels
        );
        Ok(())
    }

    fn set_params(&mut self, params: DspParams) -> Result<(), DspError> {
        params.validate()?;
        self.params = params;
        if let Some(stretcher) = &self.stretcher {
            stretcher.set_params(&params);
        }
        Ok(())
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<(), DspError> {
        let Some(stretcher) = &mut self.stretcher else {
            return Err(error("Processor not prepared (call prepare)"));
        };
        let frames = (input.len() / stretcher.channels) as u32;
        unsafe { soundtouch_put_samples(stretcher.handle, input.as_ptr(), frames) };
        stretcher.retrieve_available(output);
        Ok(())
    }

    fn latency_frames(&self) -> usize {
        self.stretcher.as_ref().map_or(0, |stretcher| {
            let latency =
                unsafe { soundtouch_get_setting(stretcher.handle, SETTING_INITIAL_LATENCY) };
            usize::try_from(latency).unwrap_or(0)
        })
    }

    fn reset(&mut self) -> Result<(), DspError> {
        if let Some(stretcher) = &self.stretcher {
            unsafe { soundtouch_clear(stretcher.handle) };
        }
        Ok(())
    }

    fn drain(&mut self, output: &mut Vec<f32>) -> Result<(), DspError> {
        if let Some(stretcher) = &mut self.stretcher {
            unsafe { soundtouch_flush(stretcher.handle) };
            stretcher.retrieve_available(output);
        }
        Ok(())
    }
}
