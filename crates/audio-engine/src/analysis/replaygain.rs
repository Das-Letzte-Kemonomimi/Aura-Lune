//! ReplayGain 2.0 loudness analysis (`rganalysis`) and tag writing.

use crate::elements::{RunningPipeline, connect_audio_pad, link_chain, make, make_with, pad};
use crate::{AnalysisError, TagError, tag_file};
use gst::prelude::*;
use gstreamer as gst;
use gstreamer_audio as gst_audio;
use lofty::file::TaggedFileExt;
use lofty::tag::{ItemKey, ItemValue, TagItem};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{Duration, Instant};

const MAX_ANALYSIS: Duration = Duration::from_secs(60);

/// EBU R128 / ReplayGain 2.0 loudness analysis result for a track.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReplayGainAnalysisResult {
    /// Track gain in dB (Track Gain, e.g. -5.2 dB).
    pub track_gain_db: f64,
    /// Track peak amplitude (Track Peak, 1.0 = 0 dBFS).
    pub track_peak: f64,
    /// Reference level in dB SPL (default 89.0 dB SPL).
    pub reference_level_db: f64,
    /// Album gain in dB, if it was computed.
    pub album_gain_db: Option<f64>,
    /// Album peak amplitude, if it was computed.
    pub album_peak: Option<f64>,
}

/// Runs a full, bit-exact EBU R128 / ReplayGain 2.0 loudness analysis of a track
/// through a GStreamer `rganalysis` + `fakesink` pipeline (faster than real time).
pub fn analyze_track_replaygain(
    uri_or_path: &str,
) -> Result<ReplayGainAnalysisResult, AnalysisError> {
    let _ = gst::init();
    let uri = crate::uri::media_uri_checked(uri_or_path)?;
    let caps = gst_audio::AudioCapsBuilder::new()
        .format(gst_audio::AudioFormat::F32le)
        .rate(44100)
        .channels(2)
        .build();
    let mut result = ReplayGainAnalysisResult {
        track_gain_db: 0.0,
        track_peak: 1.0,
        reference_level_db: 89.0,
        album_gain_db: None,
        album_peak: None,
    };

    let pipeline = RunningPipeline(gst::Pipeline::new());
    let decoder = make_with("uridecodebin", |e| e.property("uri", &uri))?;
    let chain = [
        make("audioconvert")?,
        make("audioresample")?,
        make_with("capsfilter", |e| e.property("caps", &caps))?,
        make_with("rganalysis", |e| {
            e.property("forced", true)
                .property("reference-level", result.reference_level_db)
        })?,
        make_with("fakesink", |e| e.property("sync", false))?,
    ];
    pipeline
        .add(&decoder)
        .and_then(|()| pipeline.add_many(&chain))
        .map_err(|e| format!("Failed to add elements: {e}"))?;
    link_chain(&chain, "the ReplayGain analysis")?;
    connect_audio_pad(&decoder, pad(&chain[0], "sink")?);
    pipeline
        .set_state(gst::State::Playing)
        .map_err(|e| format!("Failed to start the pipeline: {e:?}"))?;

    let bus = pipeline.bus().ok_or("The pipeline has no bus")?;
    let started = Instant::now();
    loop {
        if started.elapsed() > MAX_ANALYSIS {
            return Err(AnalysisError::Timeout(
                "ReplayGain analysis timed out (60s)".to_string(),
            ));
        }
        let Some(message) = bus.timed_pop(gst::ClockTime::from_mseconds(100)) else {
            continue;
        };
        match message.view() {
            gst::MessageView::Tag(tag) => {
                let tags = tag.tags();
                if let Some(gain) = tags.get::<gst::tags::TrackGain>() {
                    result.track_gain_db = gain.get();
                }
                if let Some(peak) = tags.get::<gst::tags::TrackPeak>() {
                    result.track_peak = peak.get();
                }
                if let Some(level) = tags.get::<gst::tags::ReferenceLevel>() {
                    result.reference_level_db = level.get();
                }
                if let Some(gain) = tags.get::<gst::tags::AlbumGain>() {
                    result.album_gain_db = Some(gain.get());
                }
                if let Some(peak) = tags.get::<gst::tags::AlbumPeak>() {
                    result.album_peak = Some(peak.get());
                }
            }
            gst::MessageView::Eos(..) => return Ok(result),
            gst::MessageView::Error(err) => {
                return Err(format!("Audio pipeline analysis error: {}", err.error()).into());
            }
            _ => {}
        }
    }
}

/// Writes the computed ReplayGain tags (track gain and track peak) to the audio file.
pub fn write_replaygain_tags_to_file(
    path: &str,
    gain: f64,
    peak: f64,
) -> Result<(), AnalysisError> {
    let path = Path::new(path);
    let mut file = tag_file::open(path)?;
    let has_primary = file.primary_tag().is_some();
    let tag = if has_primary {
        file.primary_tag_mut()
    } else {
        file.first_tag_mut()
    };
    let tag = tag.ok_or(TagError::NoTagContainer)?;
    for (key, text) in [
        (ItemKey::ReplayGainTrackGain, format!("{gain:.2} dB")),
        (ItemKey::ReplayGainTrackPeak, format!("{peak:.6}")),
    ] {
        tag.insert(TagItem::new(key, ItemValue::Text(text)));
    }
    Ok(tag_file::save_tags(&file, path)?)
}
