//! Non-destructive GStreamer-based audio format transcoder with DSP effects.
//!
//! SAFETY RULE:
//! The input file is ALWAYS read-only. The app never modifies
//! or deletes the source file. A file at the output path is only replaced when the caller allows it.

mod effects;
mod encoder;
mod run;

use crate::error::AudioEngineError;
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange, scale_by_speed};
use effects::link_effects;
use encoder::link_encoder;
use gst::prelude::*;
use gstreamer as gst;
use run::{run_to_end, seek_to_range};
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
            |_| false,
            None::<fn(f64, u64, u64)>,
        )
    }

    /// Variant that reports transcoding progress in real time (callback every ~150 ms).
    ///
    /// The output is written to `<target>.partial` and gets its final name only after EOS, so an
    /// interrupted or failed export never leaves a half-written file or destroys an existing one.
    ///
    /// A file at the output path is replaced only if `may_replace` agrees. It is asked before the
    /// export and again right before the file would be replaced: long exports leave time for one to
    /// appear or to become part of the library.
    pub fn transcode_with_dsp_and_progress<F>(
        input_path: impl AsRef<Path>,
        output_path: impl AsRef<Path>,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
        may_replace: impl Fn(&Path) -> bool,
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
        if std::fs::symlink_metadata(&output).is_ok() && !may_replace(&output) {
            return Err(Self::output_exists());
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
        .and_then(|()| Self::move_into_place(&partial, &output, may_replace));
        if result.is_err() {
            let _ = std::fs::remove_file(&partial);
        }
        result
    }

    fn output_exists() -> AudioEngineError {
        AudioEngineError::Validation("The output file already exists".into())
    }

    /// Gives the finished export its final name. A plain rename would replace whatever is there, so
    /// a free name is first claimed with an empty file, which fails if another one was faster.
    fn move_into_place(
        partial: &Path,
        output: &Path,
        may_replace: impl Fn(&Path) -> bool,
    ) -> Result<(), AudioEngineError> {
        let claim = std::fs::File::create_new(output);
        let is_claimed = match claim {
            Ok(_) => true,
            Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e.into()),
            Err(_) if may_replace(output) => false,
            Err(_) => return Err(Self::output_exists()),
        };
        std::fs::rename(partial, output).map_err(|e| {
            if is_claimed {
                let _ = std::fs::remove_file(output);
            }
            AudioEngineError::Io(e)
        })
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
        input: &Path,
        output: &Path,
        format: ExportFormat,
        dsp_settings: Option<&DspExportSettings>,
        time_range: Option<&TimeRange>,
        progress_cb: Option<F>,
    ) -> Result<(), AudioEngineError>
    where
        F: Fn(f64, u64, u64) + Send + 'static,
    {
        if let Some(parent) = output.parent()
            && !parent.as_os_str().is_empty()
        {
            let _ = std::fs::create_dir_all(parent);
        }

        if let Some(range) = time_range
            && let Some(end) = range.end_ms
            && end <= range.start_ms
        {
            return Err(AudioEngineError::Validation(
                "The end time (marker B) must be greater than the start time (marker A)".into(),
            ));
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

        crate::pads::connect_audio_pad(&decodebin, convert_sink_pad);

        audioconvert.link(&audioresample)?;

        let source_for_encoder = match dsp_settings.filter(|s| s.is_active()) {
            Some(dsp) => link_effects(&pipeline, &audioresample, dsp)?,
            None => audioresample.clone(),
        };

        link_encoder(&pipeline, &source_for_encoder, &filesink, format)?;

        if let Some(range) = time_range.filter(|r| r.is_active()) {
            seek_to_range(&pipeline, &audioresample, range)?;
        }

        let speed_ratio = dsp_settings
            .filter(|s| s.is_active())
            .map_or(1.0, DspExportSettings::speed_ratio);
        run_to_end(&pipeline, time_range, speed_ratio, progress_cb)?;
        info!("File converted and saved: {}", output.display());
        Ok(())
    }
}
