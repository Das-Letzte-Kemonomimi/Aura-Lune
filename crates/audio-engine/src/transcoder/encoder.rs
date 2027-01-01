//! The encoder, and the container where the format needs one.

use super::*;

/// Builds the elements that turn samples into the bytes of a `format` file.
pub(super) fn encoder_chain(format: ExportFormat) -> Result<Vec<gst::Element>, AudioEngineError> {
    // Always convert the sample format (audioconvert + audioresample) right before the encoder.
    // This is critical: encoders (flacenc in particular) accept only integer
    // PCM samples (S16LE, S24LE, S32LE), and without audioconvert the pipeline hangs in caps negotiation
    // (producing an empty 0-byte file without ever reaching EOS).
    let mut chain = vec![
        make("audioconvert")?,
        make("audioresample")?,
        make_with("queue", |queue| {
            queue
                .property("max-size-buffers", 0u32)
                .property("max-size-bytes", 0u32)
                .property("max-size-time", 3_000_000_000u64)
        })?,
    ];
    match format {
        ExportFormat::Opus { bitrate_kbps } => {
            let bitrate = (bitrate_kbps * 1000) as i32;
            chain.push(make_with("opusenc", |encoder| {
                encoder.property("bitrate", bitrate)
            })?);
            chain.push(make("oggmux")?);
        }
        ExportFormat::Flac { compression_level } => {
            let encoder = make("flacenc")?;
            encoder.set_property_from_str("quality", &compression_level.min(8).to_string());
            chain.push(encoder);
        }
        ExportFormat::Wav => chain.push(make("wavenc")?),
    }
    Ok(chain)
}
