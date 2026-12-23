//! Sound sources: loading files/streams, stems and multitrack projects.

use super::*;

struct LoadingGuard<'a> {
    target: &'a AtomicU64,
    gen: u64,
}

impl Drop for LoadingGuard<'_> {
    fn drop(&mut self) {
        let _ = self
            .target
            .compare_exchange(self.gen, 0, Ordering::SeqCst, Ordering::SeqCst);
    }
}

impl AudioEngine {
    /// Registers the host resolver for `auralune-provider://` logical URIs.
    pub fn set_stream_uri_resolver(&self, resolver: StreamUriResolver) {
        let _ = self.stream_uri_resolver.set(resolver);
    }

    /// Loads a local file or URI for playback, including Japanese characters and spaces in the URI.
    pub fn load_uri(&self, uri_or_path: &str) -> Result<(), AudioEngineError> {
        let _ = self.load_uri_checked(uri_or_path)?;
        Ok(())
    }

    /// Loads `uri_or_path` unless a newer `load_uri*` call superseded it while resolving
    /// a remote `auralune-provider://` stream. Returns `true` when loaded, `false` if superseded.
    pub(crate) fn load_uri_checked(&self, uri_or_path: &str) -> Result<bool, AudioEngineError> {
        let req_gen = self.load_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let is_provider_uri = uri_or_path.starts_with("auralune-provider://");
        self.loading_gen.store(req_gen, Ordering::SeqCst);
        let _loading_guard = LoadingGuard {
            target: &self.loading_gen,
            gen: req_gen,
        };
        let (stored_uri, resolved_source) = if is_provider_uri {
            let resolver = self.stream_uri_resolver.get().ok_or_else(|| {
                AudioEngineError::Validation(
                    "No provider stream resolver is configured for remote playback.".to_string(),
                )
            })?;
            let resolve_started = std::time::Instant::now();
            let resolved = resolver(uri_or_path)?;
            info!(
                "Resolved remote source in {} ms: {}",
                resolve_started.elapsed().as_millis(),
                uri_or_path
            );
            (uri_or_path.to_string(), resolved)
        } else {
            let uri = crate::uri::media_uri_checked(uri_or_path)?;
            (uri.clone(), ResolvedSourceUri::from_uri(uri))
        };
        let _source_guard = self.source_lock.lock_safe();

        if self.load_generation.load(Ordering::SeqCst) != req_gen {
            info!(
                "Skipping superseded source load for URI: {}",
                domain::redact::redact_urls(&stored_uri)
            );
            return Ok(false);
        }

        let (pipeline, queue_sink_pad) = self.teardown_source_unlocked()?;
        let spec = deck::SourceSpec {
            resolved: resolved_source,
            provider: is_provider_uri,
        };
        self.install_deck_unlocked(&pipeline, &queue_sink_pad, stored_uri, spec)?;
        Ok(true)
    }

    /// Loads the current queue item ahead of the first Play, so that Play only has to start it.
    /// The position stored for it is kept. Returns `false` when there is nothing to load, when
    /// something is loaded already, or when another load has started: that one goes first.
    ///
    /// A provider track is left alone: resolving it goes to the network.
    pub fn preload_current(&self) -> Result<bool, AudioEngineError> {
        let load_generation = self.load_generation.load(Ordering::SeqCst);
        let Some(item) = self.current_queue_item() else {
            return Ok(false);
        };
        if item.uri.starts_with("auralune-provider://") {
            return Ok(false);
        }
        let uri = crate::uri::media_uri_checked(&item.uri)?;

        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_in) = {
            let inner = self.inner.lock_safe();
            let idle = inner.current_uri.is_none()
                && inner.deck.is_none()
                && inner.stem_mixer_elements.is_none();
            if !idle || self.load_generation.load(Ordering::SeqCst) != load_generation {
                return Ok(false);
            }
            (inner.pipeline.clone(), inner.queue_in.clone())
        };
        let queue_sink_pad = queue_in
            .static_pad("sink")
            .ok_or(AudioEngineError::MissingElement("queue_in.sink"))?;
        let spec = deck::SourceSpec {
            resolved: ResolvedSourceUri::from_uri(uri.clone()),
            provider: false,
        };
        self.install_deck_unlocked(&pipeline, &queue_sink_pad, uri, spec)?;
        Ok(true)
    }

    /// Builds the decoder for `spec` and makes it the current source. Callers must hold
    /// `self.source_lock` and have removed the source before it.
    fn install_deck_unlocked(
        &self,
        pipeline: &gst::Pipeline,
        queue_sink_pad: &gst::Pad,
        uri: String,
        spec: deck::SourceSpec,
    ) -> Result<(), AudioEngineError> {
        let (crossfade_ms, settings) = {
            let inner = self.inner.lock_safe();
            (inner.crossfade_duration_ms, inner.gain_settings())
        };
        // A mixer only where a crossfade can happen; otherwise tracks are joined sample-exactly.
        let mixed = crossfade_ms > 0 && spec.is_local_file();
        let deck = deck::Deck::new(pipeline, queue_sink_pad, spec, mixed, settings)?;

        info!("Loaded URI: {}", domain::redact::redact_urls(&uri));
        let mut inner = self.inner.lock_safe();
        inner.deck = Some(deck);
        if !uri.starts_with("stem") {
            inner.original_track_uri = Some(uri.clone());
            inner.active_stem_project_id = None;
        }
        inner.current_uri = Some(uri);
        inner.state = PlaybackState::Stopped;
        Ok(())
    }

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
                inner.original_track_uri = Some(orig);
            }
            inner.active_stem_project_id = None;
            inner.stem_mixer_elements = Some(StemMixerHandles {
                audiomixer,
                gain: gain_el,
                stem_volumes,
                stem_elements,
                project_mix: None,
            });
            inner.stem_mixer_state = initial_state;
            inner.current_uri = Some(format!("stems://{}", stems.track_id));
            Self::prepare_stem_start_locked(&mut inner, seek_pos, start_playing);
            (inner.volume.clone(), inner.source_gen)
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
        inner.stem_mixer_state = state.clone();

        if let Some(ref handles) = inner.stem_mixer_elements {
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
        inner.stem_mixer_state.clone()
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
                inner.original_track_uri = Some(orig);
            }
            inner.active_stem_project_id = Some(project_id);
            inner.stem_mixer_elements = Some(StemMixerHandles {
                audiomixer,
                gain: gain_el,
                stem_volumes,
                stem_elements,
                project_mix: Some((channels.to_vec(), master_volume)),
            });
            inner.current_uri = Some(format!("stemproject://{project_id}"));
            Self::prepare_stem_start_locked(&mut inner, seek_pos, start_playing);
            (inner.volume.clone(), inner.source_gen)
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

        if let Some(ref mut handles) = inner.stem_mixer_elements {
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
        inner.stem_mixer_elements.as_ref()?.project_mix.clone()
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
                .unwrap_or(inner.base_media_pos);
            let was_playing = inner.state == PlaybackState::Playing;
            let uri = inner.original_track_uri.clone().or_else(|| {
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
        inner.stem_mixer_elements.is_some()
    }

    /// ID of the active stem project (if one is loaded).
    pub fn active_stem_project_id(&self) -> Option<i64> {
        let inner = self.inner.lock_safe();
        inner.active_stem_project_id
    }

    /// URI of the original track associated with the stems.
    pub fn original_track_uri(&self) -> Option<String> {
        let inner = self.inner.lock_safe();
        inner.original_track_uri.clone()
    }

    /// Returns the player's current loaded URI (global).
    pub fn current_uri(&self) -> Option<String> {
        let inner = self.inner.lock_safe();
        inner.current_uri.clone()
    }

    /// Stops the pipeline and removes the current source (decoder or stem mixer) without holding
    /// `inner` across GStreamer's `State::Null` transition. Callers must hold `self.source_lock`.
    pub(super) fn teardown_source_unlocked(
        &self,
    ) -> Result<(gst::Pipeline, gst::Pad), AudioEngineError> {
        self.bump_fade_generation();
        let (pipeline, queue_in, dsp, sink, old_deck, old_stems) = {
            let mut inner = self.inner.lock_safe();
            inner.cached_duration = None;
            inner.current_uri = None;
            inner.state = PlaybackState::Stopped;
            inner.base_media_pos = Duration::ZERO;
            inner.base_sink_pts = Duration::ZERO;
            inner.pending_seek = None;
            inner.deferred_seek_muted = false;
            inner.deferred_seek_started_at = None;
            inner.source_gen = inner.source_gen.wrapping_add(1);
            self.source_gen.store(inner.source_gen, Ordering::SeqCst);
            (
                inner.pipeline.clone(),
                inner.queue_in.clone(),
                inner.dsp.clone(),
                inner.sink.clone(),
                inner.deck.take(),
                inner.stem_mixer_elements.take(),
            )
        };

        let _ = self.close_output(&pipeline);
        dsp.reset();
        self.apply_output_target(&sink);

        let queue_sink_pad = queue_in
            .static_pad("sink")
            .ok_or_else(|| AudioEngineError::MissingElement("queue_in.sink"))?;
        if let Some(peer) = queue_sink_pad.peer() {
            let _ = peer.unlink(&queue_sink_pad);
        }

        if let Some(old_deck) = old_deck {
            old_deck.remove(&pipeline);
        }
        if let Some(old_stems) = old_stems {
            let _ = old_stems.audiomixer.set_state(gst::State::Null);
            for el in &old_stems.stem_elements {
                let _ = el.set_state(gst::State::Null);
                let _ = pipeline.remove(el);
            }
            let _ = pipeline.remove(&old_stems.audiomixer);
            let _ = old_stems.gain.element().set_state(gst::State::Null);
            let _ = pipeline.remove(old_stems.gain.element());
        }
        Ok((pipeline, queue_sink_pad))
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
        decoder.connect_pad_added(move |_bin, src_pad| {
            let caps = src_pad
                .current_caps()
                .unwrap_or_else(|| src_pad.query_caps(None));
            let is_audio = caps
                .structure(0)
                .is_some_and(|s| s.name().starts_with("audio/"));
            if is_audio && !conv_sink_pad.is_linked() {
                let _ = src_pad.link(&conv_sink_pad);
            }
        });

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
        inner.base_media_pos = pos;
        inner.base_sink_pts = pos;
        inner.pending_seek = seek_pos.filter(|p| !p.is_zero());
        inner.deferred_seek_muted = false;
        inner.deferred_seek_started_at = None;
        inner.state = if start_playing {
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
            if inner.source_gen != start_source_gen {
                return;
            }
            inner.base_media_pos = pos;
            inner.base_sink_pts = pos;
            if seeked {
                inner.pending_seek = None;
                inner.deferred_seek_muted = false;
                inner.deferred_seek_started_at = None;
                drop(inner);
                volume.set_property("volume", self.fade_level());
            } else {
                inner.pending_seek = Some(pos);
                inner.deferred_seek_muted = true;
                inner.deferred_seek_started_at = Some(Instant::now());
            }
        } else {
            volume.set_property("volume", self.fade_level());
        }
        let _ = pipeline.set_state(gst::State::Playing);
    }
}
