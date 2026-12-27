//! Playing the separated stems of a track, or the channels of a Stem Project.

use super::*;

/// One input of the stem mixer.
struct StemBranch {
    id: String,
    uri: String,
    gain: f64,
}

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
        // A provider load still resolving in the background must not replace the stems.
        self.load_generation.fetch_add(1, Ordering::SeqCst);
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_sink_pad) = self.teardown_source_unlocked()?;

        let stem_list = [
            ("vocals", &stems.vocals_path),
            ("drums", &stems.drums_path),
            ("bass", &stems.bass_path),
            ("other", &stems.other_path),
        ];
        let branches = stem_list.map(|(name, path)| StemBranch {
            id: name.to_string(),
            uri: crate::uri::media_uri(path),
            gain: initial_state.get_effective_volume(name),
        });
        let mixer = self.build_stem_mixer(&pipeline, &queue_sink_pad, &branches)?;

        let (volume_el, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if let Some(orig) = original_uri {
                inner.source.original_track_uri = Some(orig);
            }
            inner.source.active_stem_project_id = None;
            inner.source.stem_mixer_elements = Some(mixer);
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
        // A provider load still resolving in the background must not replace the project.
        self.load_generation.fetch_add(1, Ordering::SeqCst);
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_sink_pad) = self.teardown_source_unlocked()?;

        let has_solo = channels.iter().any(|c| c.solo);
        let branches: Vec<StemBranch> = channels
            .iter()
            .map(|ch| StemBranch {
                id: ch.id.clone(),
                uri: crate::uri::media_uri(&ch.file_path),
                gain: domain::effective_channel_gain(ch, has_solo, master_volume),
            })
            .collect();
        let mut mixer = self.build_stem_mixer(&pipeline, &queue_sink_pad, &branches)?;
        mixer.project_mix = Some((channels.to_vec(), master_volume));

        let (volume_el, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if let Some(orig) = original_uri {
                inner.source.original_track_uri = Some(orig);
            }
            inner.source.active_stem_project_id = Some(project_id);
            inner.source.stem_mixer_elements = Some(mixer);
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
            let mut inner = self.inner.lock_safe();
            // The position on the track: the output clock runs apart from it at another tempo.
            let pos = Self::calculate_media_position(&mut inner)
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
            if !self.load_uri_checked(&uri)? {
                return Ok(());
            }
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

    /// Builds the whole stem mixer in front of `queue_in`. When a part of it fails, the parts that
    /// are there already leave the pipeline again.
    fn build_stem_mixer(
        &self,
        pipeline: &gst::Pipeline,
        queue_sink_pad: &gst::Pad,
        branches: &[StemBranch],
    ) -> Result<StemMixerHandles, AudioEngineError> {
        let settings = self.inner.lock_safe().gain_settings();
        let mut mixer = StemMixerHandles {
            audiomixer: Self::make_element("audiomixer")?,
            gain: track_gain::TrackGain::new(None, settings)?,
            stem_volumes: std::collections::HashMap::new(),
            stem_elements: Vec::new(),
            project_mix: None,
        };
        let built = Self::link_stem_mixer(pipeline, &mixer, queue_sink_pad).and_then(|()| {
            branches
                .iter()
                .try_for_each(|branch| Self::add_stem_branch(pipeline, &mut mixer, branch))
        });
        if let Err(error) = built {
            mixer.remove(pipeline);
            return Err(error);
        }
        let _ = mixer.audiomixer.sync_state_with_parent();
        Ok(mixer)
    }

    fn make_element(factory: &'static str) -> Result<gst::Element, AudioEngineError> {
        gst::ElementFactory::make(factory)
            .build()
            .map_err(|_| AudioEngineError::MissingElement(factory))
    }

    /// Adds `audiomixer ! rgvolume` linked to the `queue_in` input (the stem / project source).
    fn link_stem_mixer(
        pipeline: &gst::Pipeline,
        mixer: &StemMixerHandles,
        queue_sink_pad: &gst::Pad,
    ) -> Result<(), AudioEngineError> {
        let gain = mixer.gain.element();
        pipeline.add_many([&mixer.audiomixer, gain])?;
        mixer
            .audiomixer
            .link(gain)
            .map_err(|_| AudioEngineError::ElementLink("Failed to link the stem mixer".into()))?;
        gain.static_pad("src")
            .ok_or(AudioEngineError::MissingElement("rgvolume.src"))?
            .link(queue_sink_pad)?;
        let _ = gain.sync_state_with_parent();
        Ok(())
    }

    /// Adds the branch of one stem: `uridecodebin → audioconvert → audioresample → volume → mixer`.
    /// Its elements are in `mixer` before anything can fail, so `mixer` can always remove them.
    fn add_stem_branch(
        pipeline: &gst::Pipeline,
        mixer: &mut StemMixerHandles,
        branch: &StemBranch,
    ) -> Result<(), AudioEngineError> {
        let decoder = Self::make_element("uridecodebin")?;
        decoder.set_property("uri", &branch.uri);
        let audioconvert = Self::make_element("audioconvert")?;
        let audioresample = Self::make_element("audioresample")?;
        let volume = Self::make_element("volume")?;
        volume.set_property("volume", branch.gain);

        let elements = [&decoder, &audioconvert, &audioresample, &volume];
        mixer.stem_elements.extend(elements.map(Clone::clone));
        pipeline.add_many(elements)?;
        gst::Element::link_many([&audioconvert, &audioresample, &volume])
            .map_err(|_| AudioEngineError::ElementLink("Failed to link the stem branch".into()))?;

        let mixer_sink_pad = mixer
            .audiomixer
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

        for element in elements {
            let _ = element.sync_state_with_parent();
        }
        mixer.stem_volumes.insert(branch.id.clone(), volume);
        Ok(())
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

#[cfg(test)]
#[path = "stems_test.rs"]
mod tests;
