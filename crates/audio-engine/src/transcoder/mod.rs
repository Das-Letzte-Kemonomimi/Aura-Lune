//! Non-destructive GStreamer-based audio format transcoder with DSP effects.
//!
//! SAFETY RULE:
//! The input file is ALWAYS read-only. The app never modifies
//! or deletes the source file. A file at the output path is only replaced when the caller allows it.

mod effects;
mod encoder;
mod output;
mod run;

use crate::elements::{
    RunningPipeline, clock_time, connect_audio_pad, link_chain, make, make_f32_filter, make_with,
    pad,
};
use crate::error::AudioEngineError;
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange};
use effects::effect_chain;
use encoder::encoder_chain;
use gst::prelude::*;
use gstreamer as gst;
pub use output::WhenTaken;
use run::{Progress, run_to_end, seek_to_range};
use std::path::{Path, PathBuf};
use tracing::{debug, error, info, warn};

/// Audio format transcoder.
pub struct Transcoder;

impl Transcoder {
    /// Converts an input file to the chosen target format, optionally applying DSP parameters
    /// (pitch shift, time stretch/tempo, rate/varispeed, equalizer, reverb) and optionally cutting
    /// a time slice (markers A and B).
    ///
    /// The source file (`input_path`) ALWAYS stays untouched on disk.
    ///
    /// `progress_cb` is called every ~150 ms.
    ///
    /// The output is written to a new `<target>.partial` and gets its final name only after EOS, so an
    /// interrupted or failed export never leaves a half-written file or destroys an existing one.
    ///
    /// `when_taken` is asked only if there is a file at the output path once the export is finished:
    /// a long one leaves time for a file to appear or to become part of the library. Returns the
    /// path of the written file, which has a number after [`WhenTaken::AddNumber`].
    pub fn transcode_with_dsp_and_progress<F>(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
        when_taken: impl FnOnce() -> WhenTaken,
        progress_cb: Option<F>,
    ) -> Result<PathBuf, AudioEngineError>
    where
        F: Fn(f64, u64, u64) + Send + 'static,
    {
        let input = input_path.as_ref();
        let input = &input
            .to_str()
            .filter(|uri| uri.starts_with("file://"))
            .map_or_else(|| input.to_path_buf(), crate::uri::local_path);
        if !input.exists() {
            return Err(AudioEngineError::FileNotFound(input.display().to_string()));
        }

        let output = crate::uri::local_path(&output_path.as_ref().to_string_lossy());
        if input.canonicalize()? == resolve_with_ancestor(&output) {
            return Err(AudioEngineError::Validation(
                "The output file path must not be the same as the input file".into(),
            ));
        }

        if let Some(parent) = output.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)?;
        }
        let mut partial_name = output.as_os_str().to_owned();
        partial_name.push(".partial");
        // A file that already has this name is not ours to write to or to remove.
        let partial = output::reserve(&PathBuf::from(partial_name))?;
        let result = transcode_to(
            input,
            &partial,
            format,
            dsp_settings.filter(|dsp| dsp.is_active()),
            time_range.copied().filter(TimeRange::is_active),
            progress_cb.as_ref().map(|report| report as Progress),
        )
        .and_then(|()| {
            output::move_into_place(&partial, &output, when_taken).map_err(AudioEngineError::Io)
        });
        if result.is_err() {
            let _ = std::fs::remove_file(&partial);
        }
        result
    }
}

/// The real path of a file that may not exist yet: links are resolved in the part that does.
fn resolve_with_ancestor(path: &Path) -> PathBuf {
    if let Ok(resolved) = path.canonicalize() {
        return resolved;
    }
    match (path.parent(), path.file_name()) {
        (Some(parent), Some(name))
            if !parent.as_os_str().is_empty() && std::fs::symlink_metadata(path).is_err() =>
        {
            resolve_with_ancestor(parent).join(name)
        }
        _ => path.to_path_buf(),
    }
}

fn transcode_to(
    input: &Path,
    output: &Path,
    format: ExportFormat,
    dsp: Option<&DspExportSettings>,
    range: Option<TimeRange>,
    progress: Option<Progress>,
) -> Result<(), AudioEngineError> {
    if let Some(range) = range
        && range.end_ms.is_some_and(|end| end <= range.start_ms)
    {
        return Err(AudioEngineError::Validation(
            "The end time (marker B) must be greater than the start time (marker A)".into(),
        ));
    }

    gst::init()?;
    info!(
        "Starting transcoding: {} -> {} ({}) [DSP active: {}, A-B range active: {}]",
        input.display(),
        output.display(),
        format.display_name(),
        dsp.is_some(),
        range.is_some()
    );

    let pipeline = RunningPipeline(gst::Pipeline::with_name("auralune-transcoder-pipeline"));
    let source = make_with("filesrc", |e| e.property("location", input))?;
    let decoder = make("decodebin")?;
    pipeline.add_many([&source, &decoder])?;
    source.link(&decoder)?;

    let converter = make("audioconvert")?;
    let resampler = make("audioresample")?;
    let mut chain = vec![converter.clone(), resampler.clone()];
    if let Some(dsp) = dsp {
        chain.extend(effect_chain(dsp)?);
    }
    chain.extend(encoder_chain(format)?);
    chain.push(make_with("filesink", |e| e.property("location", output))?);
    pipeline.add_many(&chain)?;
    link_chain(&chain, "the export chain")?;
    connect_audio_pad(&decoder, pad(&converter, "sink")?);

    if let Some(range) = range {
        seek_to_range(&pipeline, &resampler, range)?;
    }
    let speed_ratio = dsp.map_or(1.0, DspExportSettings::speed_ratio);
    run_to_end(&pipeline, range, speed_ratio, progress)?;
    info!("File converted and saved: {}", output.display());
    Ok(())
}
