//! Non-destructive GStreamer-based audio format transcoder with DSP effects.
//!
//! SAFETY RULE:
//! The input file is ALWAYS read-only. The app never modifies
//! or deletes the source file.

use crate::error::AudioEngineError;
use domain::transcode::{scale_by_speed, DspExportSettings, ExportFormat, TimeRange};
use gst::prelude::*;
use gstreamer as gst;
use std::path::Path;
use tracing::{debug, error, info, warn};

/// Audio format transcoder.
pub struct Transcoder;

impl Transcoder {
    /// Converts an input file to the chosen target format (no DSP changes, whole track).
    ///
    /// The source file (`input_path`) stays untouched on disk.
    pub fn transcode(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
    ) -> Result<(), AudioEngineError> {
        Self::transcode_with_dsp(input_path, output_path, format, None, None)
    }

    /// Converts a time slice (A-B markers) of an input file to the target format.
    pub fn transcode_range(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        time_range: &TimeRange,
    ) -> Result<(), AudioEngineError> {
        Self::transcode_with_dsp(input_path, output_path, format, None, Some(time_range))
    }

    /// Converts an input file to the chosen target format, optionally applying DSP parameters
    /// (pitch shift, time stretch/tempo, rate/varispeed, equalizer, reverb) and optionally cutting
    /// a time slice (markers A and B).
    ///
    /// The source file (`input_path`) ALWAYS stays untouched on disk.
    pub fn transcode_with_dsp(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
    ) -> Result<(), AudioEngineError> {
        Self::transcode_with_dsp_and_progress(
            input_path,
            output_path,
            format,
            dsp_settings,
            time_range,
            None::<fn(f64, u64, u64)>,
        )
    }

    /// Variant that reports transcoding progress in real time (callback every ~150 ms).
    ///
    /// The output is written to `<target>.partial` and replaces the target file only after EOS, so an
    /// interrupted or failed export never leaves a half-written file or destroys an existing one.
    pub fn transcode_with_dsp_and_progress<F>(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
        progress_cb: Option<F>,
    ) -> Result<(), AudioEngineError>
    where
        F: Fn(f64, u64, u64) + Send + 'static,
    {
        let input_raw = input_path.as_ref();
        let input_buf = input_raw
            .to_str()
            .filter(|s| s.starts_with("file://"))
            .map(crate::uri::local_path);
        let input = input_buf.as_deref().unwrap_or(input_raw);
        if !input.exists() {
            return Err(AudioEngineError::FileNotFound(input.display().to_string()));
        }

        let output = crate::uri::local_path(&output_path.as_ref().to_string_lossy());
        let input_canonical = input.canonicalize()?;
        let output_resolved = Self::resolve_with_ancestor(&output);
        if input_canonical == output_resolved {
            return Err(AudioEngineError::Validation(
                "The output file path must not be the same as the input file".into(),
            ));
        }

        let mut partial_name = output.as_os_str().to_owned();
        partial_name.push(".partial");
        let partial = std::path::PathBuf::from(partial_name);
        let result = Self::transcode_to(
            input,
            &partial,
            format,
            dsp_settings,
            time_range,
            progress_cb,
        )
        .and_then(|()| std::fs::rename(&partial, &output).map_err(AudioEngineError::Io));
        if result.is_err() {
            let _ = std::fs::remove_file(&partial);
        }
        result
    }

    fn resolve_with_ancestor(path: &Path) -> std::path::PathBuf {
        if let Ok(canon) = path.canonicalize() {
            return canon;
        }
        let mut existing = path;
        let mut rest = Vec::new();
        while std::fs::symlink_metadata(existing).is_err() {
            match (existing.parent(), existing.file_name()) {
                (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => {
                    rest.push(name.to_owned());
                    existing = parent;
                }
                _ => return path.to_path_buf(),
            }
        }
        let mut resolved = existing
            .canonicalize()
            .unwrap_or_else(|_| existing.to_path_buf());
        for part in rest.into_iter().rev() {
            resolved.push(part);
        }
        resolved
    }

    fn transcode_to<F>(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
        progress_cb: Option<F>,
    ) -> Result<(), AudioEngineError>
    where
        F: Fn(f64, u64, u64) + Send + 'static,
    {
        let input_raw = input_path.as_ref();
        let input_buf = input_raw
            .to_str()
            .filter(|s| s.starts_with("file://"))
            .map(crate::uri::local_path);
        let input = input_buf.as_deref().unwrap_or(input_raw);

        let output_raw = output_path.as_ref();
        let output_buf = output_raw
            .to_str()
            .filter(|s| s.starts_with("file://"))
            .map(crate::uri::local_path);
        let output = output_buf.as_deref().unwrap_or(output_raw);

        if let Some(parent) = output.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(parent);
            }
        }

        if !input.exists() {
            return Err(AudioEngineError::FileNotFound(input.display().to_string()));
        }

        if let Some(range) = time_range {
            if let Some(end) = range.end_ms {
                if end <= range.start_ms {
                    return Err(AudioEngineError::Validation(
                        "The end time (marker B) must be greater than the start time (marker A)"
                            .into(),
                    ));
                }
            }
        }

        let input_canonical = input.canonicalize()?;
        if let Ok(output_canonical) = output.canonicalize() {
            if input_canonical == output_canonical {
                return Err(AudioEngineError::Validation(
                    "The output file path must not be the same as the input file".into(),
                ));
            }
        }

        gst::init()?;

        let dsp_active = dsp_settings.is_some_and(|s| s.is_active());
        let range_active = time_range.is_some_and(|r| r.is_active());
        info!(
            "Starting transcoding: {} -> {} ({}) [DSP active: {}, A-B range active: {}]",
            input.display(),
            output.display(),
            format.display_name(),
            dsp_active,
            range_active
        );

        let pipeline = gst::Pipeline::with_name("auralune-transcoder-pipeline");

        let filesrc = gst::ElementFactory::make("filesrc")
            .property("location", input.to_str().unwrap_or_default())
            .build()
            .map_err(|_| AudioEngineError::MissingElement("filesrc"))?;

        let decodebin = gst::ElementFactory::make("decodebin")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("decodebin"))?;

        let audioconvert = gst::ElementFactory::make("audioconvert")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("audioconvert"))?;

        let audioresample = gst::ElementFactory::make("audioresample")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("audioresample"))?;

        let filesink = gst::ElementFactory::make("filesink")
            .property("location", output.to_str().unwrap_or_default())
            .build()
            .map_err(|_| AudioEngineError::MissingElement("filesink"))?;

        pipeline.add_many([
            &filesrc,
            &decodebin,
            &audioconvert,
            &audioresample,
            &filesink,
        ])?;
        filesrc.link(&decodebin)?;

        // Link the decodebin output to audioconvert once an audio pad appears
        let convert_sink_pad = audioconvert
            .static_pad("sink")
            .ok_or_else(|| AudioEngineError::MissingElement("audioconvert.sink"))?;

        decodebin.connect_pad_added(move |_bin, src_pad| {
            if convert_sink_pad.is_linked() {
                return;
            }
            let caps = src_pad
                .current_caps()
                .unwrap_or_else(|| src_pad.query_caps(None));
            if let Some(structure) = caps.structure(0) {
                if structure.name().starts_with("audio/") {
                    let _ = src_pad.link(&convert_sink_pad);
                }
            }
        });

        audioconvert.link(&audioresample)?;

        // Optional DSP processing chain (pitch, tempo, rate, reverb, EQ)
        let source_for_encoder = if let Some(dsp) = dsp_settings.filter(|s| s.is_active()) {
            let caps_f32 = gst::Caps::builder("audio/x-raw")
                .field("format", "F32LE")
                .build();
            let capsfilter_dsp = gst::ElementFactory::make("capsfilter")
                .property("caps", &caps_f32)
                .build()
                .map_err(|_| AudioEngineError::MissingElement("capsfilter"))?;

            let _ = crate::dsp_node::register_dsp_element();

            let selected_engine = match dsp
                .engine
                .as_deref()
                .map(dsp_api::DspEngine::from_name)
                .unwrap_or(dsp_api::DspEngine::RubberBand)
            {
                dsp_api::DspEngine::Bypass => dsp_api::DspEngine::RubberBand,
                engine => engine,
            };

            info!(
                "Transcoder: initialising the DSP processor {:?} (tempo={}, pitch={}, rate={})",
                selected_engine, dsp.tempo_ratio, dsp.pitch_semitones, dsp.rate_ratio
            );

            let dsp_elem = crate::dsp_node::AuraluneDsp::new(Some("transcoder_dsp"));
            let dsp_params = dsp_api::DspParams {
                tempo_ratio: dsp.tempo_ratio,
                pitch_semitones: dsp.pitch_semitones,
                rate_ratio: dsp.rate_ratio,
                engine: selected_engine,
            };
            if let Err(e) = dsp_elem.set_params(dsp_params) {
                warn!("set_params failed in the transcoder: {:?}", e);
            }
            dsp_elem.set_engine(selected_engine);

            let audioconvert_post = gst::ElementFactory::make("audioconvert")
                .build()
                .map_err(|_| AudioEngineError::MissingElement("audioconvert"))?;

            pipeline.add_many([&capsfilter_dsp, dsp_elem.upcast_ref(), &audioconvert_post])?;
            audioresample.link(&capsfilter_dsp)?;
            capsfilter_dsp.link(&dsp_elem)?;

            // The A-B seek happens in SOURCE time, so the segment reaching the DSP element has
            // `stop = B`. The stretcher emits `(B - A) / speed` of output starting at PTS A, which
            // for speed < 1 runs past B. Downstream encoders clip buffers to the segment, so
            // replace it with an open-ended one: the stream still ends by EOS once the decoder
            // has delivered the whole source range and the DSP element has drained its tail.
            if let Some(dsp_src) = dsp_elem.static_pad("src") {
                dsp_src.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, |_pad, info| {
                    let Some(gst::PadProbeData::Event(ref event)) = info.data else {
                        return gst::PadProbeReturn::Ok;
                    };
                    let gst::EventView::Segment(seg) = event.view() else {
                        return gst::PadProbeReturn::Ok;
                    };
                    let Ok(src_seg) = seg.segment().clone().downcast::<gst::ClockTime>() else {
                        return gst::PadProbeReturn::Ok;
                    };
                    let mut open = gst::FormattedSegment::<gst::ClockTime>::new();
                    open.set_start(src_seg.start());
                    open.set_time(src_seg.time());
                    open.set_position(src_seg.position());
                    open.set_base(src_seg.base());
                    let replacement = gst::event::Segment::builder(&open)
                        .seqnum(event.seqnum())
                        .build();
                    info.data = Some(gst::PadProbeData::Event(replacement));
                    gst::PadProbeReturn::Ok
                });
            }

            let mut last_elem = dsp_elem.upcast::<gst::Element>();

            // Freeverb
            if dsp.reverb_level > 0.001 {
                if let Ok(freeverb) = gst::ElementFactory::make("freeverb")
                    .property("level", dsp.reverb_level)
                    .property("room-size", 0.5f32)
                    .property("damping", 0.2f32)
                    .property("width", 1.0f32)
                    .build()
                {
                    pipeline.add(&freeverb)?;
                    last_elem.link(&freeverb)?;
                    last_elem = freeverb;
                }
            }

            // Equalizer 10-bands
            if let Some(ref bands) = dsp.eq_bands {
                if let Ok(eq) = gst::ElementFactory::make("equalizer-10bands").build() {
                    for (i, &gain) in bands.iter().take(10).enumerate() {
                        let prop = format!("band{i}");
                        let clamped = gain.clamp(-24.0, 12.0);
                        eq.set_property(&prop, clamped);
                    }
                    pipeline.add(&eq)?;
                    last_elem.link(&eq)?;
                    last_elem = eq;
                }
            }

            last_elem.link(&audioconvert_post)?;
            audioconvert_post
        } else {
            audioresample.clone()
        };

        // Always convert the sample format (audioconvert + audioresample) right before the encoder.
        // This is critical: encoders (flacenc in particular) accept only integer
        // PCM samples (S16LE, S24LE, S32LE), and without audioconvert the pipeline hangs in caps negotiation
        // (producing an empty 0-byte file without ever reaching EOS).
        let audioconvert_enc = gst::ElementFactory::make("audioconvert")
            .name("transcoder_audioconvert_enc")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("audioconvert"))?;
        let audioresample_enc = gst::ElementFactory::make("audioresample")
            .name("transcoder_audioresample_enc")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("audioresample"))?;
        let queue_enc = gst::ElementFactory::make("queue")
            .name("transcoder_queue_enc")
            .property("max-size-buffers", 0u32)
            .property("max-size-bytes", 0u32)
            .property("max-size-time", 3_000_000_000u64)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("queue"))?;

        pipeline.add_many([&audioconvert_enc, &audioresample_enc, &queue_enc])?;
        source_for_encoder.link(&audioconvert_enc)?;
        audioconvert_enc.link(&audioresample_enc)?;
        audioresample_enc.link(&queue_enc)?;
        let final_source = queue_enc;

        // Add the encoder and optional muxer for the target format
        match format {
            ExportFormat::Opus { bitrate_kbps } => {
                let opusenc = gst::ElementFactory::make("opusenc")
                    .property("bitrate", (bitrate_kbps * 1000) as i32)
                    .build()
                    .map_err(|_| AudioEngineError::MissingElement("opusenc"))?;

                let oggmux = gst::ElementFactory::make("oggmux")
                    .build()
                    .map_err(|_| AudioEngineError::MissingElement("oggmux"))?;

                pipeline.add_many([&opusenc, &oggmux])?;
                final_source.link(&opusenc)?;
                opusenc.link(&oggmux)?;
                oggmux.link(&filesink)?;
            }
            ExportFormat::Flac { compression_level } => {
                let flacenc = gst::ElementFactory::make("flacenc")
                    .build()
                    .map_err(|_| AudioEngineError::MissingElement("flacenc"))?;
                flacenc.set_property_from_str("quality", &compression_level.min(8).to_string());

                pipeline.add(&flacenc)?;
                final_source.link(&flacenc)?;
                flacenc.link(&filesink)?;
            }
            ExportFormat::Wav => {
                let wavenc = gst::ElementFactory::make("wavenc")
                    .build()
                    .map_err(|_| AudioEngineError::MissingElement("wavenc"))?;

                pipeline.add(&wavenc)?;
                final_source.link(&wavenc)?;
                wavenc.link(&filesink)?;
            }
        }

        // If an A-B time range is set, first go to Paused (preroll),
        // then do an accurate seek to point A with a stop condition at point B.
        if let Some(range) = time_range.filter(|r| r.is_active()) {
            pipeline.set_state(gst::State::Paused)?;
            let (state_change, cur_state, _) = pipeline.state(gst::ClockTime::from_seconds(5));
            if state_change.is_err() || cur_state != gst::State::Paused {
                let _ = pipeline.set_state(gst::State::Null);
                return Err(AudioEngineError::Pipeline(
                    "Failed to bring the pipeline to Paused before the A-B seek".into(),
                ));
            }

            let start = gst::ClockTime::from_mseconds(range.start_ms);
            let (stop_type, stop) = match range.end_ms {
                Some(end) => (gst::SeekType::Set, Some(gst::ClockTime::from_mseconds(end))),
                None => (gst::SeekType::None, gst::ClockTime::NONE),
            };

            // Seek directly on the audioresample element (before the 'pitch' DSP processor).
            // That way the A and B points are read on the source file's absolute timeline
            // and are not distorted or rescaled by the DSP effect's tempo and rate.
            let seek_res = audioresample.seek(
                1.0,
                gst::SeekFlags::FLUSH | gst::SeekFlags::ACCURATE,
                gst::SeekType::Set,
                start,
                stop_type,
                stop,
            );
            if let Err(e) = seek_res {
                debug!(
                    "Accurate (ACCURATE) A-B seek failed ({}); retrying with a standard FLUSH",
                    e
                );
                audioresample.seek(
                    1.0,
                    gst::SeekFlags::FLUSH,
                    gst::SeekType::Set,
                    start,
                    stop_type,
                    stop,
                )?;
            }
        }

        // Start the pipeline and wait for the end (EOS) or an error
        pipeline.set_state(gst::State::Playing)?;

        let bus = pipeline.bus().ok_or_else(|| {
            AudioEngineError::Pipeline("The transcoder pipeline has no bus".into())
        })?;

        let mut got_eos = false;
        // The limit applies to stalls, not the whole export: long tracks (and a slow RubberBand) may
        // take as long as they need while the pipeline position keeps advancing.
        let stall_timeout = std::time::Duration::from_secs(60);
        let mut last_advance = std::time::Instant::now();
        let mut last_position: Option<u64> = None;
        let mut last_progress_report = std::time::Instant::now();
        let speed_ratio = dsp_settings
            .filter(|s| s.is_active())
            .map_or(1.0, DspExportSettings::speed_ratio);

        while last_advance.elapsed() < stall_timeout {
            let position = pipeline
                .query_position::<gst::ClockTime>()
                .map(|t| t.nseconds());
            if position.is_some() && position != last_position {
                last_position = position;
                last_advance = std::time::Instant::now();
            }
            if let Some(msg) = bus.timed_pop_filtered(
                gst::ClockTime::from_mseconds(150),
                &[
                    gst::MessageType::Eos,
                    gst::MessageType::Error,
                    gst::MessageType::Warning,
                ],
            ) {
                use gst::MessageView;
                match msg.view() {
                    MessageView::Eos(..) => {
                        debug!("Transcoding finished (EOS)");
                        got_eos = true;
                        break;
                    }
                    MessageView::Error(err) => {
                        let err_msg =
                            format!("Transcoding error: {} ({:?})", err.error(), err.debug());
                        error!("{}", err_msg);
                        let _ = pipeline.set_state(gst::State::Null);
                        return Err(AudioEngineError::Pipeline(err_msg));
                    }
                    MessageView::Warning(warn) => {
                        warn!("Transcoder warning: {} ({:?})", warn.error(), warn.debug());
                    }
                    _ => {}
                }
            }

            if let Some(ref cb) = progress_cb {
                if last_progress_report.elapsed() >= std::time::Duration::from_millis(150) {
                    last_progress_report = std::time::Instant::now();
                    let mut q_pos = gst::query::Position::new(gst::Format::Time);
                    let mut q_dur = gst::query::Duration::new(gst::Format::Time);

                    let pos_ms = if pipeline.query(&mut q_pos) {
                        match q_pos.result() {
                            gst::GenericFormattedValue::Time(Some(t)) => Some(t.mseconds()),
                            _ => None,
                        }
                    } else {
                        None
                    };

                    let dur_ms = if pipeline.query(&mut q_dur) {
                        match q_dur.result() {
                            gst::GenericFormattedValue::Time(Some(t)) => Some(t.mseconds()),
                            _ => None,
                        }
                    } else {
                        None
                    };

                    if let Some(p) = pos_ms {
                        // The range is in source time, but the position reported by the pipeline
                        // is output time (stretched by the DSP speed), so the expected total is too.
                        let (effective_p, effective_d) = match time_range {
                            Some(r) => (
                                p.saturating_sub(r.start_ms),
                                r.output_duration_ms(dur_ms.unwrap_or(0), speed_ratio),
                            ),
                            None => (p, scale_by_speed(dur_ms.unwrap_or(0), speed_ratio)),
                        };

                        let percent = if effective_d > 0 {
                            (effective_p as f64 / effective_d as f64 * 100.0).clamp(0.0, 99.0)
                        } else {
                            0.0
                        };

                        cb(percent, effective_p, effective_d);
                    }
                }
            }
        }

        if !got_eos {
            let _ = pipeline.set_state(gst::State::Null);
            return Err(AudioEngineError::Pipeline(
                "Transcoding has stalled for 60 s (no progress and no EOS)".into(),
            ));
        }

        if let Some(ref cb) = progress_cb {
            cb(100.0, 0, 0);
        }

        pipeline.set_state(gst::State::Null)?;
        info!("File converted and saved: {}", output.display());
        Ok(())
    }
}
