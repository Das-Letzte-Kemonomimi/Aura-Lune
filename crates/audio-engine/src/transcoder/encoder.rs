//! The encoder, and the container where the format needs one.

use super::*;

/// Links `source` through sample conversion and the encoder for `format` into `filesink`.
pub(super) fn link_encoder(
    pipeline: &gst::Pipeline,
    source: &gst::Element,
    filesink: &gst::Element,
    format: ExportFormat,
) -> Result<(), AudioEngineError> {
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
    source.link(&audioconvert_enc)?;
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
            oggmux.link(filesink)?;
        }
        ExportFormat::Flac { compression_level } => {
            let flacenc = gst::ElementFactory::make("flacenc")
                .build()
                .map_err(|_| AudioEngineError::MissingElement("flacenc"))?;
            flacenc.set_property_from_str("quality", &compression_level.min(8).to_string());

            pipeline.add(&flacenc)?;
            final_source.link(&flacenc)?;
            flacenc.link(filesink)?;
        }
        ExportFormat::Wav => {
            let wavenc = gst::ElementFactory::make("wavenc")
                .build()
                .map_err(|_| AudioEngineError::MissingElement("wavenc"))?;

            pipeline.add(&wavenc)?;
            final_source.link(&wavenc)?;
            wavenc.link(filesink)?;
        }
    }
    Ok(())
}
