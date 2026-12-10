//! ReplayGain. Every track has its own `rgvolume` ahead of the point where tracks join, so two
//! overlapping tracks each play at their own gain, and one track's tags never reach the next.

use super::*;

/// The user's ReplayGain choice, as applied to a track.
#[derive(Debug, Clone, Copy)]
pub(super) struct GainSettings {
    pub(super) config: ReplayGainConfig,
    /// Album Gain instead of Track Gain (the Album mode, or Auto while a whole album plays).
    pub(super) album_mode: bool,
}

/// The `rgvolume` of one source.
pub(super) struct TrackGain {
    rgvolume: gst::Element,
    /// Gain and peak measured outside the stream, see
    /// [`ResolvedSourceUri::replaygain_track_gain_db`]; `None` for ordinary files.
    known: Option<(f64, Option<f64>)>,
}

impl TrackGain {
    pub(super) fn new(
        known: Option<(f64, Option<f64>)>,
        settings: GainSettings,
    ) -> Result<Self, AudioEngineError> {
        let rgvolume = gst::ElementFactory::make("rgvolume")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("rgvolume"))?;
        let gain = Self { rgvolume, known };
        gain.apply(settings);
        Ok(gain)
    }

    pub(super) fn element(&self) -> &gst::Element {
        &self.rgvolume
    }

    pub(super) fn apply(&self, settings: GainSettings) {
        let off = settings.config.mode == ReplayGainMode::Off;
        // With ReplayGain off the samples pass through unmodified.
        if let Some(volume) = self
            .rgvolume
            .clone()
            .dynamic_cast::<gst::Bin>()
            .ok()
            .and_then(|bin| bin.by_name("rgvolume-volume"))
            .and_then(|elem| elem.dynamic_cast::<gst_base::BaseTransform>().ok())
        {
            volume.set_passthrough(off);
        }
        if off {
            self.rgvolume.set_property("pre-amp", 0.0f64);
            self.rgvolume.set_property("fallback-gain", 0.0f64);
            self.rgvolume.set_property("headroom", 0.0f64);
            return;
        }
        self.rgvolume
            .set_property("album-mode", settings.album_mode);
        let params = match self.known {
            Some((gain_db, peak)) => settings
                .config
                .rgvolume_params_for_known_gain(gain_db, peak),
            None => settings.config.rgvolume_params(),
        };
        self.rgvolume.set_property("pre-amp", params.pre_amp_db);
        self.rgvolume
            .set_property("fallback-gain", params.fallback_gain_db);
        // Raised headroom lets untagged boosts through; rglimiter guards the peaks.
        self.rgvolume.set_property("headroom", params.headroom_db);
    }

    /// (target gain, applied gain) in dB.
    pub(super) fn gains(&self) -> (f64, f64) {
        (
            self.rgvolume.property("target-gain"),
            self.rgvolume.property("result-gain"),
        )
    }
}

impl PipelineInner {
    pub(super) fn gain_settings(&self) -> GainSettings {
        GainSettings {
            config: self.replaygain_config,
            album_mode: self.replaygain_album_mode,
        }
    }

    /// Pushes the current settings to the playing and prepared tracks. A track that is fading out
    /// keeps its level, so a change at the handover cannot make it jump.
    pub(super) fn apply_replaygain(&self) {
        let settings = self.gain_settings();
        if let Some(deck) = &self.deck {
            deck.current.gain().apply(settings);
            if let Some(next) = &deck.next {
                next.source.gain().apply(settings);
            }
        }
        if let Some(stems) = &self.stem_mixer_elements {
            stems.gain.apply(settings);
        }
    }

    /// (target gain, applied gain) of the playing source in dB.
    pub(super) fn replaygain_gains(&self) -> (f64, f64) {
        if let Some(deck) = &self.deck {
            return deck.current.gain().gains();
        }
        self.stem_mixer_elements
            .as_ref()
            .map_or((0.0, 0.0), |stems| stems.gain.gains())
    }
}
