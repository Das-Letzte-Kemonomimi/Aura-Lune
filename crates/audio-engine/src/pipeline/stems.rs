//! Playing the separated stems of a track, or the channels of a Stem Project.

use super::*;
use crate::elements::{connect_audio_pad, link_chain, make, pad};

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
        let branches = [
            ("vocals", &stems.vocals_path),
            ("drums", &stems.drums_path),
            ("bass", &stems.bass_path),
            ("other", &stems.other_path),
        ]
        .map(|(name, path)| StemBranch {
            id: name.to_string(),
            uri: crate::uri::media_uri(path),
            gain: initial_state.get_effective_volume(name),
        });
        self.load_mixer(&branches, seek_pos, start_playing, |source, _| {
            if original_uri.is_some() {
                source.original_track_uri = original_uri;
            }
            source.active_stem_project_id = None;
            source.stem_mixer_state = initial_state;
            source.current_uri = Some(format!("stems://{}", stems.track_id));
        })?;
        info!("Loaded stems for track {}", stems.track_id);
        Ok(())
    }

    /// Updates the gain and mute state of each track in the stem mixer in real time.
    pub fn set_stem_mixer_state(&self, state: StemMixerState) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        if let Some(stems) = inner.source.stems() {
            for (name, volume) in &stems.stem_volumes {
                volume.set_property("volume", state.get_effective_volume(name));
            }
        }
        inner.source.stem_mixer_state = state;
        Ok(())
    }

    /// Returns the current stem mixer state.
    pub fn get_stem_mixer_state(&self) -> StemMixerState {
        self.inner.lock_safe().source.stem_mixer_state.clone()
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
        let has_solo = channels.iter().any(|c| c.solo);
        let branches: Vec<StemBranch> = channels
            .iter()
            .map(|ch| StemBranch {
                id: ch.id.clone(),
                uri: crate::uri::media_uri(&ch.file_path),
                gain: domain::effective_channel_gain(ch, has_solo, master_volume),
            })
            .collect();
        self.load_mixer(&branches, seek_pos, start_playing, |source, mixer| {
            if original_uri.is_some() {
                source.original_track_uri = original_uri;
            }
            source.active_stem_project_id = Some(project_id);
            source.current_uri = Some(format!("stemproject://{project_id}"));
            mixer.project_mix = Some((channels.to_vec(), master_volume));
        })?;
        info!(
            "Loaded stem project {project_id} ({} channels)",
            channels.len()
        );
        Ok(())
    }

    /// Replaces the source with a mixer of `branches`, which `describe` says what it is, and starts
    /// it at `seek_pos` if asked to.
    fn load_mixer(
        &self,
        branches: &[StemBranch],
        seek_pos: Option<Duration>,
        start_playing: bool,
        describe: impl FnOnce(&mut SourceState, &mut StemMixerHandles),
    ) -> Result<(), AudioEngineError> {
        // A provider load still resolving in the background must not replace the stems.
        self.load_generation.fetch_add(1, Ordering::SeqCst);
        let _source_guard = self.source_lock.lock_safe();
        self.teardown_source_unlocked();
        let mut mixer = self.build_stem_mixer(branches)?;

        let start = seek_pos.filter(|pos| !pos.is_zero());
        {
            let mut inner = self.inner.lock_safe();
            describe(&mut inner.source, &mut mixer);
            inner.source.loaded = Loaded::Stems(mixer);
            let base = start.unwrap_or_default();
            inner.transport.rebase(base, base);
            inner.transport.pending_seek = start;
            inner.transport.state = if start_playing {
                PlaybackState::Playing
            } else {
                PlaybackState::Stopped
            };
        }
        if !start_playing {
            return Ok(());
        }
        let is_in_place = match start {
            Some(pos) => {
                self.set_fade_level(0.0);
                self.preroll_at(pos).unwrap_or(false)
            }
            None => true,
        };
        if is_in_place {
            self.set_fade_level(self.fade_level());
        }
        let _ = self.graph.pipeline.set_state(gst::State::Playing);
        Ok(())
    }

    /// Updates the gains of every project channel in real time.
    pub fn apply_stem_project_mix(
        &self,
        channels: &[StemChannel],
        master_volume: f32,
    ) -> Result<(), AudioEngineError> {
        let has_solo = channels.iter().any(|c| c.solo);
        if let Loaded::Stems(stems) = &mut self.inner.lock_safe().source.loaded {
            if stems.project_mix.is_some() {
                stems.project_mix = Some((channels.to_vec(), master_volume));
            }
            for ch in channels {
                if let Some(volume) = stems.stem_volumes.get(&ch.id) {
                    let gain = domain::effective_channel_gain(ch, has_solo, master_volume);
                    volume.set_property("volume", gain);
                }
            }
        }
        Ok(())
    }

    /// Channels and master volume of the Stem Project being played, as heard: fader moves that
    /// were never saved included. `None` while no project plays.
    pub fn stem_project_mix(&self) -> Option<(Vec<StemChannel>, f32)> {
        self.inner.lock_safe().source.stems()?.project_mix.clone()
    }

    /// Restores playback of the original track (leaving the stem mixer / stem project),
    /// keeping the current playback position and state (Playing / Paused).
    pub fn restore_original_track(&self) -> Result<(), AudioEngineError> {
        let (orig_uri, pos, was_playing) = {
            let mut inner = self.inner.lock_safe();
            // The position on the track: the output clock runs apart from it at another tempo.
            let pos = inner.media_position();
            let was_playing = inner.transport.state == PlaybackState::Playing;
            let uri = inner.source.original_track_uri.clone();
            let uri = uri.or_else(|| self.current_item().map(|item| item.uri));
            (uri, pos, was_playing)
        };
        let uri = orig_uri.ok_or_else(|| {
            AudioEngineError::FileNotFound("No saved original track to restore".into())
        })?;
        info!(
            "Restoring the original track: {uri} (position: {pos:?}, was_playing: {was_playing})"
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
    }

    /// Whether stems (audiomixer) are active in the audio pipeline.
    pub fn is_stems_active(&self) -> bool {
        self.inner.lock_safe().source.stems().is_some()
    }

    /// ID of the active stem project (if one is loaded).
    pub fn active_stem_project_id(&self) -> Option<i64> {
        self.inner.lock_safe().source.active_stem_project_id
    }

    /// Builds the whole stem mixer in front of `queue_in`. When a part of it fails, the parts that
    /// are there already leave the pipeline again.
    fn build_stem_mixer(
        &self,
        branches: &[StemBranch],
    ) -> Result<StemMixerHandles, AudioEngineError> {
        let settings = self.inner.lock_safe().gain_settings();
        let mut mixer = StemMixerHandles {
            audiomixer: make("audiomixer")?,
            gain: track_gain::TrackGain::new(None, settings)?,
            stem_volumes: std::collections::HashMap::new(),
            stem_elements: Vec::new(),
            project_mix: None,
        };
        let built = Self::link_stem_mixer(&self.graph, &mixer).and_then(|()| {
            branches.iter().try_for_each(|branch| {
                Self::add_stem_branch(&self.graph.pipeline, &mut mixer, branch)
            })
        });
        if let Err(error) = built {
            mixer.remove();
            return Err(error);
        }
        let _ = mixer.audiomixer.sync_state_with_parent();
        Ok(mixer)
    }

    /// Adds `audiomixer ! rgvolume` linked to the `queue_in` input (the stem / project source).
    fn link_stem_mixer(graph: &Graph, mixer: &StemMixerHandles) -> Result<(), AudioEngineError> {
        let gain = mixer.gain.element();
        graph.pipeline.add_many([&mixer.audiomixer, gain])?;
        link_chain([&mixer.audiomixer, gain], "the stem mixer")?;
        pad(gain, "src")?.link(&graph.queue_in_pad)?;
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
        let decoder = make("uridecodebin")?;
        decoder.set_property("uri", &branch.uri);
        let audioconvert = make("audioconvert")?;
        let audioresample = make("audioresample")?;
        let volume = make("volume")?;
        volume.set_property("volume", branch.gain);

        let elements = [&decoder, &audioconvert, &audioresample, &volume];
        mixer.stem_elements.extend(elements.map(Clone::clone));
        pipeline.add_many(elements)?;
        link_chain([&audioconvert, &audioresample, &volume], "a stem branch")?;

        let mixer_sink_pad = mixer
            .audiomixer
            .request_pad_simple("sink_%u")
            .ok_or(AudioEngineError::MissingElement("audiomixer.sink_%u"))?;
        pad(&volume, "src")?.link(&mixer_sink_pad)?;
        connect_audio_pad(&decoder, pad(&audioconvert, "sink")?);

        for element in elements {
            let _ = element.sync_state_with_parent();
        }
        mixer.stem_volumes.insert(branch.id.clone(), volume);
        Ok(())
    }
}

#[cfg(test)]
#[path = "stems_test.rs"]
mod tests;
