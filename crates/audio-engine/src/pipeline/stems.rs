//! Playing the separated stems of a track, or the channels of a Stem Project.

use super::*;

impl AudioEngine {
    /// Loads a track's separated stems into the pipeline with a synchronous multitrack mixer (audiomixer).
    ///
    /// Each stem (vocals, drums, bass, other) has its own `volume` element,
    /// which allows smooth, silent balance changes, solo and instant vocal muting (karaoke mode).
    pub fn load_stems(
        &self,
        stems: &StemSeparationData,
        initial_state: StemMixerState,
        original_uri: Option<String>,
        seek_pos: Option<Duration>,
        start_playing: bool,
    ) -> Result<(), AudioEngineError> {
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_sink_pad) = self.teardown_source_unlocked()?;
        let (audiomixer, gain_el) = self.add_stem_mixer(&pipeline, &queue_sink_pad)?;

        let stem_list = [
            ("vocals", &stems.vocals_path),
            ("drums", &stems.drums_path),
            ("bass", &stems.bass_path),
            ("other", &stems.other_path),
        ];

        let mut stem_volumes = std::collections::HashMap::new();
        let mut stem_elements = Vec::new();

        for (name, path_str) in stem_list {
            let uri = crate::uri::media_uri(path_str);
            let gain = initial_state.get_effective_volume(name);
            let (volume, elements) = Self::add_stem_branch(&pipeline, &audiomixer, &uri, gain)?;
            stem_volumes.insert(name.to_string(), volume);
            stem_elements.extend(elements);
        }

        let _ = audiomixer.sync_state_with_parent();

        let (volume_el, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if let Some(orig) = original_uri {
                inner.source.original_track_uri = Some(orig);
            }
            inner.source.active_stem_project_id = None;
            inner.source.stem_mixer_elements = Some(StemMixerHandles {
                audiomixer,
                gain: gain_el,
                stem_volumes,
                stem_elements,
                project_mix: None,
            });
            inner.source.stem_mixer_state = initial_state;
            inner.source.current_uri = Some(format!("stems://{}", stems.track_id));
            Self::prepare_stem_start_locked(&mut inner, seek_pos, start_playing);
            (inner.volume.clone(), inner.transport.source_gen)
        };

        if start_playing {
            self.finish_stem_start_unlocked(&pipeline, &volume_el, seek_pos, start_source_gen);
        }

        info!("Loaded stems for track {}", stems.track_id);
        Ok(())
    }

    /// Updates the gain and mute state of each track in the stem mixer in real time.
    pub fn set_stem_mixer_state(&self, state: StemMixerState) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.source.stem_mixer_state = state.clone();

        if let Some(ref handles) = inner.source.stem_mixer_elements {
            for (name, vol_el) in &handles.stem_volumes {
                let eff_vol = state.get_effective_volume(name);
                vol_el.set_property("volume", eff_vol);
            }
        }
        Ok(())
    }

    /// Returns the current stem mixer state.
    pub fn get_stem_mixer_state(&self) -> StemMixerState {
        let inner = self.inner.lock_safe();
        inner.source.stem_mixer_state.clone()
    }

    /// Loads the multitrack for a stem project (Moises-like stem project) with any number of channels.
    /// All channels are mixed sample-accurately by an `audiomixer`
    /// integrated with the main DSP chain (Rubber Band, SoundTouch, EQ, limiter).
    pub fn load_stem_project_channels(
        &self,
        project_id: i64,
        channels: &[StemChannel],
        master_volume: f32,
        original_uri: Option<String>,
        seek_pos: Option<Duration>,
        start_playing: bool,
    ) -> Result<(), AudioEngineError> {
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_sink_pad) = self.teardown_source_unlocked()?;
        let (audiomixer, gain_el) = self.add_stem_mixer(&pipeline, &queue_sink_pad)?;

        let has_solo = channels.iter().any(|c| c.solo);
        let mut stem_volumes = std::collections::HashMap::new();
        let mut stem_elements = Vec::new();

        for ch in channels {
            let uri = crate::uri::media_uri(&ch.file_path);
            let gain = domain::effective_channel_gain(ch, has_solo, master_volume);
            let (volume, elements) = Self::add_stem_branch(&pipeline, &audiomixer, &uri, gain)?;
            stem_volumes.insert(ch.id.clone(), volume);
            stem_elements.extend(elements);
        }

        let _ = audiomixer.sync_state_with_parent();

        let (volume_el, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if let Some(orig) = original_uri {
                inner.source.original_track_uri = Some(orig);
            }
            inner.source.active_stem_project_id = Some(project_id);
            inner.source.stem_mixer_elements = Some(StemMixerHandles {
                audiomixer,
                gain: gain_el,
                stem_volumes,
                stem_elements,
                project_mix: Some((channels.to_vec(), master_volume)),
            });
            inner.source.current_uri = Some(format!("stemproject://{project_id}"));
            Self::prepare_stem_start_locked(&mut inner, seek_pos, start_playing);
            (inner.volume.clone(), inner.transport.source_gen)
        };

        if start_playing {
            self.finish_stem_start_unlocked(&pipeline, &volume_el, seek_pos, start_source_gen);
        }

        info!(
            "Loaded stem project {} ({} channels)",
            project_id,
            channels.len()
        );
        Ok(())
    }

    /// Updates the gains of every project channel in real time.
    pub fn apply_stem_project_mix(
        &self,
        channels: &[StemChannel],
        master_volume: f32,
    ) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        let has_solo = channels.iter().any(|c| c.solo);

        if let Some(ref mut handles) = inner.source.stem_mixer_elements {
            if handles.project_mix.is_some() {
                handles.project_mix = Some((channels.to_vec(), master_volume));
            }
            for ch in channels {
                let gain = domain::effective_channel_gain(ch, has_solo, master_volume);

                if let Some(vol_el) = handles.stem_volumes.get(&ch.id) {
                    vol_el.set_property("volume", gain);
                }
            }
        }
        Ok(())
    }

    /// Channels and master volume of the Stem Project being played, as heard: fader moves that
    /// were never saved included. `None` while no project plays.
    pub fn stem_project_mix(&self) -> Option<(Vec<StemChannel>, f32)> {
        let inner = self.inner.lock_safe();
        inner
            .source
            .stem_mixer_elements
            .as_ref()?
            .project_mix
            .clone()
    }

    /// Restores playback of the original track (leaving the stem mixer / stem project),
    /// keeping the current playback position and state (Playing / Paused).
    pub fn restore_original_track(&self) -> Result<(), AudioEngineError> {
        let (orig_uri, pos, was_playing) = {
            let inner = self.inner.lock_safe();
            let pos = inner
                .pipeline
                .query_position::<gst::ClockTime>()
                .map(|t| Duration::from_nanos(t.nseconds()))
                .unwrap_or(inner.transport.base_media_pos);
            let was_playing = inner.transport.state == PlaybackState::Playing;
            let uri = inner.source.original_track_uri.clone().or_else(|| {
                self.queue
                    .lock_safe()
                    .current_item()
                    .map(|it| it.uri.clone())
            });
            (uri, pos, was_playing)
        };

        if let Some(uri) = orig_uri {
            info!(
                "Restoring the original track: {} (position: {:?}, was_playing: {})",
                uri, pos, was_playing
            );
            self.load_uri(&uri)?;
            if !pos.is_zero() {
                let _ = self.seek(pos);
            }
            if was_playing {
                let _ = self.play();
            }
            Ok(())
        } else {
            Err(AudioEngineError::FileNotFound(
                "No saved original track to restore".into(),
            ))
        }
    }

    /// Whether stems (audiomixer) are active in the audio pipeline.
    pub fn is_stems_active(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner.source.stem_mixer_elements.is_some()
    }

    /// ID of the active stem project (if one is loaded).
    pub fn active_stem_project_id(&self) -> Option<i64> {
        let inner = self.inner.lock_safe();
        inner.source.active_stem_project_id
    }

    /// Adds `audiomixer ! rgvolume` linked to the `queue_in` input (the stem / project source).
    fn add_stem_mixer(
        &self,
        pipeline: &gst::Pipeline,
        queue_sink_pad: &gst::Pad,
    ) -> Result<(gst::Element, track_gain::TrackGain), AudioEngineError> {
        let audiomixer = gst::ElementFactory::make("audiomixer")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("audiomixer"))?;
        let settings = self.inner.lock_safe().gain_settings();
        let gain = track_gain::TrackGain::new(None, settings)?;
        pipeline.add_many([&audiomixer, gain.element()])?;
        audiomixer
            .link(gain.element())
            .map_err(|_| AudioEngineError::ElementLink("Failed to link the stem mixer".into()))?;
        gain.element()
            .static_pad("src")
            .ok_or(AudioEngineError::MissingElement("rgvolume.src"))?
            .link(queue_sink_pad)?;
        let _ = gain.element().sync_state_with_parent();
        Ok((audiomixer, gain))
    }

    /// Builds the branch of one stem: `uridecodebin → audioconvert → audioresample → volume → mixer`.
    /// Returns the `volume` element (for the mixer controls) and every element created.
    fn add_stem_branch(
        pipeline: &gst::Pipeline,
        audiomixer: &gst::Element,
        uri: &str,
        gain: f64,
    ) -> Result<(gst::Element, [gst::Element; 4]), AudioEngineError> {
        let make = |factory: &'static str| {
            gst::ElementFactory::make(factory)
                .build()
                .map_err(|_| AudioEngineError::MissingElement(factory))
        };
        let decoder = gst::ElementFactory::make("uridecodebin")
            .property("uri", uri)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("uridecodebin"))?;
        let audioconvert = make("audioconvert")?;
        let audioresample = make("audioresample")?;
        let volume = gst::ElementFactory::make("volume")
            .property("volume", gain)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("volume"))?;

        pipeline.add_many([&decoder, &audioconvert, &audioresample, &volume])?;
        gst::Element::link_many([&audioconvert, &audioresample, &volume])
            .map_err(|_| AudioEngineError::ElementLink("Failed to link the stem branch".into()))?;

        let mixer_sink_pad = audiomixer
            .request_pad_simple("sink_%u")
            .ok_or(AudioEngineError::MissingElement("audiomixer.sink_%u"))?;
        volume
            .static_pad("src")
            .ok_or(AudioEngineError::MissingElement("volume.src"))?
            .link(&mixer_sink_pad)?;

        let conv_sink_pad = audioconvert
            .static_pad("sink")
            .ok_or(AudioEngineError::MissingElement("audioconvert.sink"))?;
        crate::pads::connect_audio_pad(&decoder, conv_sink_pad);

        for el in [&decoder, &audioconvert, &audioresample, &volume] {
            let _ = el.sync_state_with_parent();
        }
        Ok((
            volume.clone(),
            [decoder, audioconvert, audioresample, volume],
        ))
    }

    fn prepare_stem_start_locked(
        inner: &mut PipelineInner,
        seek_pos: Option<Duration>,
        start_playing: bool,
    ) {
        let pos = seek_pos.unwrap_or(Duration::ZERO);
        inner.transport.base_media_pos = pos;
        inner.transport.base_sink_pts = pos;
        inner.transport.pending_seek = seek_pos.filter(|p| !p.is_zero());
        inner.transport.deferred_seek_muted = false;
        inner.transport.deferred_seek_started_at = None;
        inner.transport.state = if start_playing {
            PlaybackState::Playing
        } else {
            PlaybackState::Stopped
        };
    }

    fn finish_stem_start_unlocked(
        &self,
        pipeline: &gst::Pipeline,
        volume: &gst::Element,
        seek_pos: Option<Duration>,
        start_source_gen: u64,
    ) {
        let target_pos = seek_pos.filter(|p| !p.is_zero());
        if let Some(pos) = target_pos {
            volume.set_property("volume", 0.0f64);
            let seeked =
                Self::preroll_and_seek_unlocked(pipeline, pos, Duration::from_millis(1500))
                    .unwrap_or(false);
            let mut inner = self.inner.lock_safe();
            if inner.transport.source_gen != start_source_gen {
                return;
            }
            inner.transport.base_media_pos = pos;
            inner.transport.base_sink_pts = pos;
            if seeked {
                inner.transport.pending_seek = None;
                inner.transport.deferred_seek_muted = false;
                inner.transport.deferred_seek_started_at = None;
                drop(inner);
                volume.set_property("volume", self.fade_level());
            } else {
                inner.transport.pending_seek = Some(pos);
                inner.transport.deferred_seek_muted = true;
                inner.transport.deferred_seek_started_at = Some(Instant::now());
            }
        } else {
            volume.set_property("volume", self.fade_level());
        }
        let _ = pipeline.set_state(gst::State::Playing);
    }
}
