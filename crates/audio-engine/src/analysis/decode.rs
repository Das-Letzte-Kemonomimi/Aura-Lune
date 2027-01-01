//! Decodes tracks to `f32` PCM samples for analysis and separation.
//!
//! Every decoder uses one [`DecodeSession`]
//! (`uridecodebin → audioconvert → audioresample → appsink`). Samples are pulled with a
//! timeout and the bus is checked for errors, so a corrupt file or a missing codec
//! ends decoding with an error instead of blocking the analysis thread forever.

use crate::AnalysisError;
use crate::elements::{
    RunningPipeline, clock_time, connect_audio_pad, link_chain, make, make_with, pad,
};
use domain::audio_report::DecodedFormat;
use gst::prelude::*;
use gstreamer as gst;
use gstreamer_app as gst_app;
use gstreamer_audio as gst_audio;
use std::time::{Duration, Instant};

/// Sample rate of the signal returned by [`decode_snippet_for_analysis`].
pub const ANALYSIS_SAMPLE_RATE: u32 = 22_050;

/// Sample rate of the signal returned by [`decode_stereo_for_stems`].
pub const STEMS_SAMPLE_RATE: u32 = 44_100;

/// Sample rate of the signal returned by [`decode_sound_clip`], as the sound model expects.
pub const SOUND_CLIP_SAMPLE_RATE: u32 = 48_000;

/// How long a seek waits for the decoder to open the file.
const SEEK_WAIT_SECS: u64 = 5;

/// How long to wait for a single buffer before checking the bus and the timeout.
const PULL_TIMEOUT: Duration = Duration::from_millis(100);

/// Why [`DecodeSession::run`] ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum DecodeEnd {
    /// The whole file was decoded.
    Eos,
    /// The caller asked to stop (enough samples collected).
    Stopped,
    /// The decode timeout was exceeded.
    TimedOut,
    /// The decoder reported an error (corrupt file, missing codec, missing file).
    Failed(String),
}

/// Sample rate and channel count of a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct NativeFormat {
    pub(super) rate: u32,
    pub(super) channels: u32,
}

fn float_caps() -> gst_audio::AudioCapsBuilder<gst::caps::NoFeature> {
    // Caps can only be built once GStreamer runs.
    let _ = gst::init();
    gst_audio::AudioCapsBuilder::new_interleaved().format(gst_audio::AudioFormat::F32le)
}

/// Pipeline decoding a file to interleaved `f32` samples, at a given or its own sample rate and
/// channel count.
pub(super) struct DecodeSession {
    pipeline: RunningPipeline,
    appsink: gst_app::AppSink,
    /// Where the decoder's own output enters the conversion.
    decoded_pad: gst::Pad,
}

impl DecodeSession {
    pub(super) fn open(uri_or_path: &str, rate: u32, channels: u32) -> Result<Self, AnalysisError> {
        Self::start(
            uri_or_path,
            &float_caps()
                .rate(rate as i32)
                .channels(channels as i32)
                .build(),
        )
    }

    /// Keeps the file's own sample rate and channel count, so nothing is resampled or mixed.
    pub(super) fn open_native(uri_or_path: &str) -> Result<Self, AnalysisError> {
        Self::start(uri_or_path, &float_caps().build())
    }

    fn start(uri_or_path: &str, caps: &gst::Caps) -> Result<Self, AnalysisError> {
        let uri = crate::uri::media_uri_checked(uri_or_path)?;
        let pipeline = RunningPipeline(gst::Pipeline::new());
        let decoder = make_with("uridecodebin", |e| e.property("uri", &uri))?;
        let appsink = gst_app::AppSink::builder()
            .caps(caps)
            .property("sync", false)
            .max_buffers(2000)
            .drop(false)
            .build();
        let chain = [
            make("audioconvert")?,
            make("audioresample")?,
            make_with("capsfilter", |e| e.property("caps", caps))?,
            appsink.clone().upcast(),
        ];
        pipeline
            .add(&decoder)
            .and_then(|()| pipeline.add_many(&chain))
            .map_err(|e| format!("Failed to add elements to the pipeline: {e}"))?;
        link_chain(&chain, "the decoder")?;
        let decoded_pad = pad(&chain[0], "sink")?;
        connect_audio_pad(&decoder, decoded_pad.clone());
        pipeline
            .set_state(gst::State::Playing)
            .map_err(|e| format!("Failed to start the decoder: {e}"))?;
        Ok(Self {
            pipeline,
            appsink,
            decoded_pad,
        })
    }

    /// Sample format of the decoder's output, known once samples have arrived.
    pub(super) fn decoded_format(&self) -> Option<DecodedFormat> {
        let caps = self.decoded_pad.current_caps()?;
        let info = gst_audio::AudioInfo::from_caps(&caps).ok()?;
        let format = info.format_info();
        Some(DecodedFormat {
            bits: format.depth(),
            is_float: format.is_float(),
        })
    }

    /// Length of the whole file, when the decoder knows it.
    pub(super) fn duration(&self) -> Option<Duration> {
        self.pipeline
            .query_duration::<gst::ClockTime>()
            .map(Duration::from)
    }

    /// Moves decoding to `position_ms`. `false` when the file cannot be sought, in which case
    /// decoding carries on from the start.
    pub(super) fn seek(&self, position_ms: u64) -> bool {
        let (opened, _, _) = self
            .pipeline
            .state(gst::ClockTime::from_seconds(SEEK_WAIT_SECS));
        opened.is_ok()
            && self
                .pipeline
                .seek_simple(
                    gst::SeekFlags::FLUSH | gst::SeekFlags::ACCURATE,
                    gst::ClockTime::from_mseconds(position_ms),
                )
                .is_ok()
    }

    /// Passes successive buffers (interleaved `f32` samples) to `on_chunk` while it returns
    /// `true` and the decoder has not finished the file, reported an error or exceeded `max_wait`.
    pub(super) fn run(
        &self,
        max_wait: Duration,
        mut on_chunk: impl FnMut(&[f32]) -> bool,
    ) -> DecodeEnd {
        self.pull(max_wait, |_, samples| on_chunk(samples))
    }

    /// Like [`Self::run`], for a session from [`Self::open_native`]: every chunk comes with the
    /// sample rate and channel count it has.
    pub(super) fn run_native(
        &self,
        max_wait: Duration,
        mut on_chunk: impl FnMut(NativeFormat, &[f32]) -> bool,
    ) -> DecodeEnd {
        let mut unreadable = false;
        let end = self.pull(max_wait, |sample, samples| {
            let info = sample.caps().map(gst_audio::AudioInfo::from_caps);
            let Some(Ok(info)) = info else {
                unreadable = true;
                return false;
            };
            let format = NativeFormat {
                rate: info.rate(),
                channels: info.channels(),
            };
            on_chunk(format, samples)
        });
        if unreadable {
            return DecodeEnd::Failed("The decoder does not say what format it produces".into());
        }
        end
    }

    fn pull(
        &self,
        max_wait: Duration,
        mut on_chunk: impl FnMut(&gst::Sample, &[f32]) -> bool,
    ) -> DecodeEnd {
        let start = Instant::now();
        let bus = self.pipeline.bus();
        let mut unaligned = Vec::new();
        loop {
            if let Some(err) = bus
                .as_ref()
                .and_then(|b| b.pop_filtered(&[gst::MessageType::Error]))
                && let gst::MessageView::Error(e) = err.view()
            {
                return DecodeEnd::Failed(e.error().to_string());
            }
            if start.elapsed() >= max_wait {
                return DecodeEnd::TimedOut;
            }
            let Some(sample) = self.appsink.try_pull_sample(clock_time(PULL_TIMEOUT)) else {
                if self.appsink.is_eos() {
                    return DecodeEnd::Eos;
                }
                continue;
            };
            let Some(buffer) = sample.buffer() else {
                continue;
            };
            let Ok(map) = buffer.map_readable() else {
                continue;
            };
            // Alignment-checked cast; an unaligned buffer is copied.
            let samples = crate::rt::f32_samples_or_copy(map.as_slice(), &mut unaligned);
            if !on_chunk(&sample, samples) {
                return DecodeEnd::Stopped;
            }
        }
    }
}

/// Turns a decoder error into an `AnalysisError` when no samples were collected.
pub(super) fn finish<T>(
    collected_any: bool,
    end: DecodeEnd,
    value: T,
    what: &str,
) -> Result<T, AnalysisError> {
    if collected_any {
        if let DecodeEnd::Failed(e) = &end {
            tracing::warn!("Decoding ({what}) stopped by an error part-way through the file: {e}");
        }
        return Ok(value);
    }
    Err(match end {
        DecodeEnd::Failed(e) => format!("Failed to decode ({what}): {e}").into(),
        DecodeEnd::TimedOut => AnalysisError::Timeout(format!("Timed out decoding ({what})")),
        _ => format!("No audio samples ({what})").into(),
    })
}

/// Decodes a representative part of a track into memory (mono, 22050 Hz F32LE).
/// The decode timeout grows with the snippet length: `max(6 s, max_duration_sec / 10)`.
/// When the timeout is exceeded a partial result is returned (with a warning in the log).
pub fn decode_snippet_for_analysis(
    uri_or_path: &str,
    max_duration_sec: f64,
) -> Result<Vec<f32>, AnalysisError> {
    let (samples, end) = decode_mono_22k(uri_or_path, max_duration_sec)?;
    if end == DecodeEnd::TimedOut {
        tracing::warn!(
            "Decoding for analysis stopped by the timeout; used {} s of audio",
            samples.len() / ANALYSIS_SAMPLE_RATE as usize
        );
    }
    Ok(samples)
}

/// Like [`decode_snippet_for_analysis`], but exceeding the timeout after collecting some samples
/// is an error: for cached results, which must not be truncated.
pub fn decode_complete_for_analysis(
    uri_or_path: &str,
    max_duration_sec: f64,
) -> Result<Vec<f32>, AnalysisError> {
    match decode_mono_22k(uri_or_path, max_duration_sec)? {
        (_, DecodeEnd::TimedOut) => Err(AnalysisError::Timeout(
            "Timed out decoding the track for analysis".to_string(),
        )),
        (samples, _) => Ok(samples),
    }
}

/// Decodes `duration_ms` of a track from `start_ms` (mono, [`SOUND_CLIP_SAMPLE_RATE`] Hz).
/// The clip is shorter when the track ends first, and starts at the beginning when the file
/// cannot be sought.
pub fn decode_sound_clip(
    uri_or_path: &str,
    start_ms: u64,
    duration_ms: u64,
) -> Result<Vec<f32>, AnalysisError> {
    let session = DecodeSession::open(uri_or_path, SOUND_CLIP_SAMPLE_RATE, 1)?;
    if start_ms > 0 && !session.seek(start_ms) {
        tracing::debug!("Could not seek in the file; taking the clip from its beginning");
    }
    let target = (duration_ms * u64::from(SOUND_CLIP_SAMPLE_RATE) / 1000) as usize;
    let max_wait = analysis_timeout(duration_ms as f64 / 1000.0);
    let (collected, end) = collect(&session, target, max_wait);
    // A truncated clip would be stored as the song's sound, so a timeout is an error.
    if end == DecodeEnd::TimedOut && !collected.is_empty() {
        return Err(AnalysisError::Timeout(
            "Timed out decoding the track for sound analysis".to_string(),
        ));
    }
    let any = !collected.is_empty();
    finish(any, end, collected, "sound clip")
}

fn analysis_timeout(max_duration_sec: f64) -> Duration {
    Duration::from_secs_f64((max_duration_sec / 10.0).max(6.0))
}

/// Takes the first `target` samples, and says why decoding stopped.
fn collect(session: &DecodeSession, target: usize, max_wait: Duration) -> (Vec<f32>, DecodeEnd) {
    // Reserves ten minutes at most: the target can lie far beyond the end of the track.
    let reserved = target.min(ANALYSIS_SAMPLE_RATE as usize * 600);
    let mut collected: Vec<f32> = Vec::with_capacity(reserved);
    let end = session.run(max_wait, |chunk| {
        let room = target.saturating_sub(collected.len());
        collected.extend_from_slice(&chunk[..chunk.len().min(room)]);
        collected.len() < target
    });
    (collected, end)
}

/// Decodes up to `max_duration_sec` seconds of a track (mono, [`ANALYSIS_SAMPLE_RATE`] Hz, F32LE).
/// Returns the samples, never none of them, and why decoding stopped.
fn decode_mono_22k(
    uri_or_path: &str,
    max_duration_sec: f64,
) -> Result<(Vec<f32>, DecodeEnd), AnalysisError> {
    let session = DecodeSession::open(uri_or_path, ANALYSIS_SAMPLE_RATE, 1)?;
    let target = (max_duration_sec * ANALYSIS_SAMPLE_RATE as f64).round() as usize;
    let (collected, end) = collect(&session, target, analysis_timeout(max_duration_sec));
    let any = !collected.is_empty();
    let samples = finish(any, end.clone(), collected, "mono")?;
    Ok((samples, end))
}

/// Decodes a track to full-band stereo ([`STEMS_SAMPLE_RATE`] Hz, F32LE, L and R channels)
/// for stem separation (HPSS / AI Neural).
pub fn decode_stereo_for_stems(
    uri_or_path: &str,
    max_duration_sec: f64,
) -> Result<(Vec<f32>, Vec<f32>, u32), AnalysisError> {
    let session = DecodeSession::open(uri_or_path, STEMS_SAMPLE_RATE, 2)?;
    let target = (max_duration_sec * STEMS_SAMPLE_RATE as f64).round() as usize;
    let capacity = target.min(STEMS_SAMPLE_RATE as usize * 600);
    let mut left: Vec<f32> = Vec::with_capacity(capacity);
    let mut right: Vec<f32> = Vec::with_capacity(capacity);
    // Stems are cached permanently, so interrupted decoding (timeout, error half-way through the
    // file) is an error, not a shorter result. The timeout grows with the snippet length.
    let max_wait = Duration::from_secs_f64((max_duration_sec / 3.0).max(30.0));
    let end = session.run(max_wait, |chunk| {
        for frame in chunk.as_chunks::<2>().0 {
            if left.len() >= target {
                return false;
            }
            left.push(frame[0]);
            right.push(frame[1]);
        }
        left.len() < target
    });
    match end {
        DecodeEnd::TimedOut if !left.is_empty() => {
            return Err(AnalysisError::Timeout(
                "Timed out decoding the track for stem separation".to_string(),
            ));
        }
        DecodeEnd::Failed(e) if !left.is_empty() => {
            return Err(format!("Decoding for stem separation stopped by an error: {e}").into());
        }
        DecodeEnd::Stopped => tracing::warn!(
            "Track longer than {max_duration_sec} s; the stems cover only its beginning"
        ),
        _ => {}
    }
    let any = !left.is_empty();
    finish(any, end, (left, right, STEMS_SAMPLE_RATE), "stereo")
}
