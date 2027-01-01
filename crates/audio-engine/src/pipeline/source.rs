//! Sound sources: loading files and streams.

use super::fades::RunningGeneration;
use super::*;
use domain::redact::redact_urls;

/// Whether the host has to resolve `uri` over the network before it can play.
pub(super) fn is_remote(uri: &str) -> bool {
    uri.starts_with("auralune-provider://")
}

impl AudioEngine {
    /// Registers the host resolver for `auralune-provider://` logical URIs.
    pub fn set_stream_uri_resolver(&self, resolver: StreamUriResolver) {
        let _ = self.stream_uri_resolver.set(resolver);
    }

    /// Loads a local file or URI for playback, including Japanese characters and spaces in the URI.
    pub fn load_uri(&self, uri_or_path: &str) -> Result<(), AudioEngineError> {
        self.load_uri_checked(uri_or_path).map(|_| ())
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
        let _loading = RunningGeneration::claim(&self.loading_gen, req_gen);
        let (uri, spec) = if is_remote(uri_or_path) {
            let resolver = self.stream_uri_resolver.get().ok_or_else(|| {
                AudioEngineError::Validation(
                    "No provider stream resolver is configured for remote playback.".to_string(),
                )
            })?;
            let started = Instant::now();
            let resolved = resolver(uri_or_path)?;
            info!(
                "Resolved remote source in {} ms: {uri_or_path}",
                started.elapsed().as_millis()
            );
            let spec = deck::SourceSpec {
                resolved,
                provider: true,
            };
            (uri_or_path.to_string(), spec)
        } else {
            let uri = crate::uri::media_uri_checked(uri_or_path)?;
            (uri.clone(), deck::SourceSpec::local(uri))
        };
        let _source_guard = self.source_lock.lock_safe();

        if !still_latest() || self.load_generation.load(Ordering::SeqCst) != req_gen {
            info!(
                "Skipping superseded source load for URI: {}",
                redact_urls(&uri)
            );
            return Ok(false);
        }

        self.teardown_source_unlocked();
        self.install_deck_unlocked(uri, spec)?;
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
        if is_remote(&item.uri) {
            return Ok(false);
        }
        let uri = crate::uri::media_uri_checked(&item.uri)?;

        let _source_guard = self.source_lock.lock_safe();
        {
            let inner = self.inner.lock_safe();
            let idle = inner.source.current_uri.is_none()
                && matches!(inner.source.loaded, Loaded::Nothing);
            if !idle || self.load_generation.load(Ordering::SeqCst) != load_generation {
                return Ok(false);
            }
        }
        self.install_deck_unlocked(uri.clone(), deck::SourceSpec::local(uri))?;
        Ok(true)
    }

    /// Builds the decoder for `spec` and makes it the current source. Callers must hold
    /// `self.source_lock` and have removed the source before it.
    fn install_deck_unlocked(
        &self,
        uri: String,
        spec: deck::SourceSpec,
    ) -> Result<(), AudioEngineError> {
        let deck = self.build_deck(spec)?;
        info!("Loaded URI: {}", redact_urls(&uri));
        let mut inner = self.inner.lock_safe();
        inner.source.loaded = Loaded::Track(Box::new(deck));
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
        self.inner.lock_safe().source.original_track_uri.clone()
    }

    /// Returns the player's current loaded URI (global).
    pub fn current_uri(&self) -> Option<String> {
        self.inner.lock_safe().source.current_uri.clone()
    }

    /// Builds a deck for `spec` in front of `queue_in`. Callers must hold `self.source_lock`.
    pub(super) fn build_deck(
        &self,
        spec: deck::SourceSpec,
    ) -> Result<deck::Deck, AudioEngineError> {
        let (crossfade_ms, settings) = {
            let inner = self.inner.lock_safe();
            (inner.transport.crossfade_duration_ms, inner.gain_settings())
        };
        // A mixer only where a crossfade can happen; otherwise tracks are joined sample-exactly.
        let mixed = crossfade_ms > 0 && spec.is_local_file();
        deck::Deck::new(&self.graph, spec, mixed, settings)
    }

    /// Stops the pipeline and removes the current source (decoder or stem mixer) without holding
    /// `inner` across GStreamer's `State::Null` transition. Callers must hold `self.source_lock`.
    pub(super) fn teardown_source_unlocked(&self) {
        self.bump_fade_generation();
        let unloaded = {
            let mut inner = self.inner.lock_safe();
            self.end_source(&mut inner);
            inner.source.unload()
        };

        let _ = self.close_output();
        self.graph.dsp.reset();
        self.apply_output_target();

        let queue_in_pad = &self.graph.queue_in_pad;
        if let Some(peer) = queue_in_pad.peer() {
            let _ = peer.unlink(queue_in_pad);
        }
        unloaded.remove();
    }
}
