//! Sound sources: loading files and streams.

use super::*;

struct LoadingGuard<'a> {
    target: &'a AtomicU64,
    generation: u64,
}

impl Drop for LoadingGuard<'_> {
    fn drop(&mut self) {
        let _ =
            self.target
                .compare_exchange(self.generation, 0, Ordering::SeqCst, Ordering::SeqCst);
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
        self.load_uri_if(uri_or_path, || true)
    }

    /// Loads `uri_or_path` unless a newer load superseded it either inside the engine or
    /// according to the caller's `still_latest` predicate (checked while holding `source_lock`).
    pub fn load_uri_if(
        &self,
        uri_or_path: &str,
        still_latest: impl Fn() -> bool,
    ) -> Result<bool, AudioEngineError> {
        let req_gen = self.load_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let is_provider_uri = uri_or_path.starts_with("auralune-provider://");
        self.loading_gen.store(req_gen, Ordering::SeqCst);
        let _loading_guard = LoadingGuard {
            target: &self.loading_gen,
            generation: req_gen,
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

        if !still_latest() || self.load_generation.load(Ordering::SeqCst) != req_gen {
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
        let Some(item) = self.current_item() else {
            return Ok(false);
        };
        if item.uri.starts_with("auralune-provider://") {
            return Ok(false);
        }
        let uri = crate::uri::media_uri_checked(&item.uri)?;

        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, queue_in) = {
            let inner = self.inner.lock_safe();
            let idle = inner.source.current_uri.is_none()
                && inner.source.deck.is_none()
                && inner.source.stem_mixer_elements.is_none();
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
            (inner.transport.crossfade_duration_ms, inner.gain_settings())
        };
        // A mixer only where a crossfade can happen; otherwise tracks are joined sample-exactly.
        let mixed = crossfade_ms > 0 && spec.is_local_file();
        let deck = deck::Deck::new(pipeline, queue_sink_pad, spec, mixed, settings)?;

        info!("Loaded URI: {}", domain::redact::redact_urls(&uri));
        let mut inner = self.inner.lock_safe();
        inner.source.deck = Some(deck);
        if !uri.starts_with("stem") {
            inner.source.original_track_uri = Some(uri.clone());
            inner.source.active_stem_project_id = None;
        }
        inner.source.current_uri = Some(uri);
        inner.transport.state = PlaybackState::Stopped;
        Ok(())
    }

    /// URI of the original track associated with the stems.
    pub fn original_track_uri(&self) -> Option<String> {
        let inner = self.inner.lock_safe();
        inner.source.original_track_uri.clone()
    }

    /// Returns the player's current loaded URI (global).
    pub fn current_uri(&self) -> Option<String> {
        let inner = self.inner.lock_safe();
        inner.source.current_uri.clone()
    }

    /// Stops the pipeline and removes the current source (decoder or stem mixer) without holding
    /// `inner` across GStreamer's `State::Null` transition. Callers must hold `self.source_lock`.
    pub(super) fn teardown_source_unlocked(
        &self,
    ) -> Result<(gst::Pipeline, gst::Pad), AudioEngineError> {
        self.bump_fade_generation();
        let (pipeline, queue_in, dsp, sink, old_deck, old_stems, unused_reverb) = {
            let mut inner = self.inner.lock_safe();
            inner.transport.cached_duration = None;
            inner.source.current_uri = None;
            inner.transport.state = PlaybackState::Stopped;
            inner.transport.base_media_pos = Duration::ZERO;
            inner.transport.base_sink_pts = Duration::ZERO;
            inner.transport.pending_seek = None;
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            inner.transport.source_gen = inner.transport.source_gen.wrapping_add(1);
            self.source_gen
                .store(inner.transport.source_gen, Ordering::SeqCst);
            let unused_reverb = self.unused_reverb(&inner);
            (
                inner.pipeline.clone(),
                inner.queue_in.clone(),
                inner.dsp.clone(),
                inner.sink.clone(),
                inner.source.deck.take(),
                inner.source.stem_mixer_elements.take(),
                unused_reverb,
            )
        };

        let _ = self.close_output(&pipeline);
        Self::park_reverb(unused_reverb);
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
            old_stems.remove(&pipeline);
        }
        Ok((pipeline, queue_sink_pad))
    }
}
