//! The effects of an export: pitch, tempo, rate, reverb and equalizer.

use super::*;

/// Adds the effects after `source` and returns the element that the encoder continues from.
pub(super) fn link_effects(
    pipeline: &gst::Pipeline,
    source: &gst::Element,
    dsp: &DspExportSettings,
) -> Result<gst::Element, AudioEngineError> {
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

    let audioconvert_post = gst::ElementFactory::make("audioconvert")
        .build()
        .map_err(|_| AudioEngineError::MissingElement("audioconvert"))?;

    pipeline.add_many([&capsfilter_dsp, dsp_elem.upcast_ref(), &audioconvert_post])?;
    source.link(&capsfilter_dsp)?;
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
    let reverb_level = if dsp.reverb_level.is_finite() {
        dsp.reverb_level.clamp(0.0, 1.0)
    } else {
        0.0
    };
    if reverb_level > 0.001
        && let Ok(freeverb) = gst::ElementFactory::make("freeverb")
            .property("level", reverb_level)
            .property("room-size", 0.5f32)
            .property("damping", 0.2f32)
            .property("width", 1.0f32)
            .build()
    {
        pipeline.add(&freeverb)?;
        last_elem.link(&freeverb)?;
        last_elem = freeverb;
    }

    // Equalizer 10-bands
    if let Some(ref bands) = dsp.eq_bands
        && let Ok(eq) = gst::ElementFactory::make("equalizer-10bands").build()
    {
        for (i, &gain) in bands.iter().take(10).enumerate() {
            let prop = format!("band{i}");
            let clamped = if gain.is_finite() {
                gain.clamp(-24.0, 12.0)
            } else {
                0.0
            };
            eq.set_property(&prop, clamped);
        }
        pipeline.add(&eq)?;
        last_elem.link(&eq)?;
        last_elem = eq;
    }

    last_elem.link(&audioconvert_post)?;
    Ok(audioconvert_post)
}
