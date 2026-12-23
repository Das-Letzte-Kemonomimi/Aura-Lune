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
    /// ReplayGain is switched off.
    off: Arc<AtomicBool>,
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
        let off = Arc::new(AtomicBool::new(false));
        hold_unity_gain_while(&rgvolume, Arc::clone(&off))?;
        let gain = Self {
            rgvolume,
            off,
            known,
        };
        gain.apply(settings);
        Ok(gain)
    }

    pub(super) fn element(&self) -> &gst::Element {
        &self.rgvolume
    }

    pub(super) fn apply(&self, settings: GainSettings) {
        let off = settings.config.mode == ReplayGainMode::Off;
        // Stored first: every property set below makes `rgvolume` work out its gain again.
        self.off.store(off, Ordering::Release);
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

/// `rgvolume` has no off switch: it applies the file's tags whatever its own properties say, by
/// setting the gain of the `volume` element inside it. While `off`, that gain goes straight back to
/// one, where `volume` passes the samples through untouched. The tags stay remembered for when
/// ReplayGain is switched on again.
fn hold_unity_gain_while(
    rgvolume: &gst::Element,
    off: Arc<AtomicBool>,
) -> Result<(), AudioEngineError> {
    let volume = rgvolume
        .downcast_ref::<gst::Bin>()
        .and_then(|bin| bin.by_name("rgvolume-volume"))
        .ok_or(AudioEngineError::MissingElement("rgvolume-volume"))?;
    volume.connect_notify(Some("volume"), move |volume, _| {
        if off.load(Ordering::Acquire) && volume.property::<f64>("volume") != 1.0 {
            volume.set_property("volume", 1.0f64);
        }
    });
    Ok(())
}

impl PipelineInner {
    pub(super) fn gain_settings(&self) -> GainSettings {
        GainSettings {
            config: self.effects.replaygain_config,
            album_mode: self.effects.replaygain_album_mode,
        }
    }

    /// Pushes the current settings to the playing and prepared tracks. A track that is fading out
    /// keeps its level, so a change at the handover cannot make it jump.
    pub(super) fn apply_replaygain(&self) {
        let settings = self.gain_settings();
        if let Some(deck) = &self.source.deck {
            deck.current.gain().apply(settings);
            if let Some(next) = &deck.next {
                next.source.gain().apply(settings);
            }
        }
        if let Some(stems) = &self.source.stem_mixer_elements {
            stems.gain.apply(settings);
        }
    }

    /// (target gain, applied gain) of the playing source in dB.
    pub(super) fn replaygain_gains(&self) -> (f64, f64) {
        if let Some(deck) = &self.source.deck {
            return deck.current.gain().gains();
        }
        self.source
            .stem_mixer_elements
            .as_ref()
            .map_or((0.0, 0.0), |stems| stems.gain.gains())
    }
}
