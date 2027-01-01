//! The effects of an export: pitch, tempo, rate, reverb and equalizer.

use super::*;
use crate::dsp_node::{AuraluneDsp, register_dsp_element};
use domain::equalizer::EqualizerState;
use dsp_api::{DspEngine, DspParams};

/// Builds the effects of an export, in the order the audio passes them.
pub(super) fn effect_chain(dsp: &DspExportSettings) -> Result<Vec<gst::Element>, AudioEngineError> {
    let _ = register_dsp_element();
    let params = DspParams {
        tempo_ratio: dsp.tempo_ratio,
        pitch_semitones: dsp.pitch_semitones,
        rate_ratio: dsp.rate_ratio,
        engine: match dsp.engine.as_deref().map(DspEngine::from_name) {
            None | Some(DspEngine::Bypass) => DspEngine::RubberBand,
            Some(engine) => engine,
        },
    };
    info!("Transcoder: initialising the DSP processor ({params:?})");
    let stretcher = AuraluneDsp::new(Some("transcoder_dsp"));
    if let Err(e) = stretcher.set_params(params) {
        warn!("set_params failed in the transcoder: {e:?}");
    }
    let mut chain = vec![make_f32_filter()?, stretcher.upcast()];

    // The export goes on without an effect whose plugin is not installed.
    if dsp.reverb_level.is_finite() && dsp.reverb_level > 0.001 {
        chain.extend(make_with("freeverb", |reverb| {
            reverb
                .property("level", dsp.reverb_level.min(1.0))
                .property("room-size", 0.5f32)
                .property("damping", 0.2f32)
                .property("width", 1.0f32)
        }));
    }
    if let Some(bands) = &dsp.eq_bands
        && let Ok(equalizer) = make("equalizer-10bands")
    {
        for (i, &gain) in bands.iter().take(10).enumerate() {
            equalizer.set_property(&format!("band{i}"), EqualizerState::clamp_gain(gain));
        }
        chain.push(equalizer);
    }
    Ok(chain)
}
