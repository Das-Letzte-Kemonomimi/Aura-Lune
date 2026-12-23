//! What the engine measures about the path from the decoder to the audio output.

use serde::{Deserialize, Serialize};

/// Read from the running pipeline for the Audio Path Inspector. `None` means that the value is not
/// known right now, for example while nothing is loaded.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AudioPathInfo {
    /// Sample rate the decoder delivers.
    pub source_sample_rate: Option<u32>,
    /// Channel count the decoder delivers.
    pub source_channels: Option<u32>,
    /// Delay added by the DSP engine; zero while it is bypassed.
    pub dsp_latency_ms: Option<f64>,
    /// GStreamer factory name of the output element, e.g. `pulsesink`.
    pub sink: Option<String>,
    /// Sample format the output element receives, e.g. `S32LE`.
    pub output_format: Option<String>,
    /// Sample rate the output element receives. The sound server may still resample it.
    pub output_sample_rate: Option<u32>,
    /// Length of the player's output queue.
    pub buffer_ms: u64,
}
