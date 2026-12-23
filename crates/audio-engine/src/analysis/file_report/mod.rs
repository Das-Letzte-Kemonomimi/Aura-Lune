//! Measures a whole file from one decode at its own sample rate: levels, loudness, dynamic range,
//! stereo image, bandwidth, silence and a spectrogram.
//!
//! Every pass is a streaming accumulator, so memory does not grow with the length of the track.

mod cutoff;
mod dynamic_range;
mod levels;
mod loudness;
mod silence;
mod spectrogram;

use super::decode::{DecodeEnd, DecodeSession, NativeFormat};
use crate::AnalysisError;
use domain::audio_report::{
    AudioMeasurements, ChannelLevels, DecodedFormat, StereoImage, TimedLevel, TrackSpectrogram,
    amplitude_db,
};
use dynamic_range::DynamicRangeMeter;
use levels::LevelMeter;
use loudness::LoudnessMeter;
use silence::SilenceMap;
use spectrogram::SpectrogramBuilder;
use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// Longest decode. A report of part of a track would be wrong, so running out of time is an error.
const MAX_DECODE: Duration = Duration::from_secs(300);

/// The measurements of a file and its spectrogram.
#[derive(Debug, Clone, PartialEq)]
pub struct FileReport {
    pub measurements: AudioMeasurements,
    pub spectrogram: TrackSpectrogram,
}

/// Decodes the whole file once and measures it. `Ok(None)` when `cancel` was set meanwhile.
pub fn analyze_audio_file(
    uri_or_path: &str,
    cancel: Option<&AtomicBool>,
) -> Result<Option<FileReport>, AnalysisError> {
    let cancelled = || cancel.is_some_and(|c| c.load(Ordering::Relaxed));
    let session = DecodeSession::open_native(uri_or_path)?;
    let mut meters: Option<Meters> = None;
    let mut failure: Option<AnalysisError> = None;
    let end = session.run_native(MAX_DECODE, |format, samples| {
        if cancelled() {
            return false;
        }
        let step = measure_chunk(&mut meters, format, samples);
        failure = step.err();
        failure.is_none()
    });
    if let Some(error) = failure {
        return Err(error);
    }
    if cancelled() {
        return Ok(None);
    }
    match end {
        DecodeEnd::Eos => {}
        DecodeEnd::TimedOut => {
            return Err(AnalysisError::Timeout(
                "Timed out decoding the track for its audio report".into(),
            ));
        }
        DecodeEnd::Failed(e) => return Err(format!("Failed to decode the track: {e}").into()),
        DecodeEnd::Stopped => return Err("Decoding stopped before the end of the track".into()),
    }
    let meters = meters.ok_or("The file holds no audio")?;
    meters.finish(session.decoded_format()).map(Some)
}

fn measure_chunk(
    meters: &mut Option<Meters>,
    format: NativeFormat,
    samples: &[f32],
) -> Result<(), AnalysisError> {
    let meters = match meters {
        Some(meters) if meters.format != format => {
            return Err("The sound format changes in the middle of the file".into());
        }
        Some(meters) => meters,
        None => meters.insert(Meters::new(format)?),
    };
    meters.push(samples)
}

struct Meters {
    format: NativeFormat,
    levels: LevelMeter,
    dynamic_range: DynamicRangeMeter,
    loudness: LoudnessMeter,
    silence: SilenceMap,
    spectrogram: SpectrogramBuilder,
}

impl Meters {
    fn new(format: NativeFormat) -> Result<Self, AnalysisError> {
        let NativeFormat { rate, channels } = format;
        if rate == 0 || channels == 0 {
            return Err("The file has no sample rate or no channels".into());
        }
        let channels = channels as usize;
        Ok(Self {
            format,
            levels: LevelMeter::new(channels),
            dynamic_range: DynamicRangeMeter::new(rate, channels),
            loudness: LoudnessMeter::new(rate, channels)?,
            silence: SilenceMap::new(rate, channels),
            spectrogram: SpectrogramBuilder::new(rate, channels),
        })
    }

    fn push(&mut self, samples: &[f32]) -> Result<(), AnalysisError> {
        let samples = without_invalid(samples);
        self.levels.push(&samples);
        self.dynamic_range.push(&samples);
        self.silence.push(&samples);
        self.spectrogram.push(&samples);
        self.loudness.push(&samples)
    }

    fn finish(self, decoded_format: Option<DecodedFormat>) -> Result<FileReport, AnalysisError> {
        let NativeFormat { rate, channels } = self.format;
        let levels = self.levels.finish();
        if levels.frames == 0 {
            return Err("The file holds no audio".into());
        }
        let to_ms = |frame: u64| frame * 1000 / u64::from(rate);
        let (loudness, true_peak) = self.loudness.finish()?;
        let ranges = self.dynamic_range.finish();
        let known: Vec<f64> = ranges.iter().copied().flatten().collect();
        let dynamic_range = (!known.is_empty()).then(|| {
            (known.iter().sum::<f64>() / known.len() as f64)
                .round()
                .max(0.0) as u32
        });
        let per_channel: Vec<ChannelLevels> = levels
            .channels
            .iter()
            .zip(&ranges)
            .map(|(ch, &range)| ChannelLevels::new(ch.peak, ch.mean_square, range))
            .collect();
        let count = levels.channels.len() as f64;
        let mean = |value: fn(&levels::ChannelTotals) -> f64| {
            levels.channels.iter().map(value).sum::<f64>() / count
        };
        let loudest = levels
            .channels
            .iter()
            .max_by(|a, b| a.peak.total_cmp(&b.peak));
        let peak = loudest.and_then(|ch| {
            Some(TimedLevel {
                level: amplitude_db(ch.peak)?,
                at_ms: to_ms(ch.peak_frame),
            })
        });
        let stereo = levels.mean_product.map(|product| {
            StereoImage::new(
                levels.channels[0].mean_square,
                levels.channels[1].mean_square,
                product,
            )
        });
        let spectrum = self.spectrogram.finish();
        Ok(FileReport {
            measurements: AudioMeasurements {
                sample_rate: rate,
                channels,
                frames: levels.frames,
                decoded_format,
                peak,
                true_peak,
                rms_db: amplitude_db(mean(|ch| ch.mean_square).sqrt()),
                dc_offset_percent: mean(|ch| ch.mean) * 100.0,
                dynamic_range,
                per_channel,
                stereo,
                tone: spectrum.tone,
                cutoff: spectrum.cutoff,
                clipping: levels.clipping(to_ms),
                silence: self.silence.finish(),
                loudness,
            },
            spectrogram: spectrum.spectrogram,
        })
    }
}

/// A broken float file can hold NaN or infinity, and a single one would spoil every sum.
fn without_invalid(samples: &[f32]) -> Cow<'_, [f32]> {
    if samples.iter().all(|s| s.is_finite()) {
        return Cow::Borrowed(samples);
    }
    Cow::Owned(
        samples
            .iter()
            .map(|&s| if s.is_finite() { s } else { 0.0 })
            .collect(),
    )
}
