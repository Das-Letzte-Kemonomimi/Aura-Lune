//! Stream URI resolution, invalidation, and pre-warming for `auralune-provider://` tracks.

use super::{cache_meta, current_registry, loudness};
use crate::AppState;
use crate::commands::queue::{find_download, persist_queue_state, swap_queued_downloads};
use audio_engine::sync::RwLockExt;
use audio_engine::{AudioEngineError, ResolvedSourceUri};
use providers::redirects::settle_stream_redirects;
use providers::{ResolvedStream, parse_logical_uri};
use std::sync::{Arc, RwLock};

/// How many upcoming queue items a pre-warm may still target. A pre-warm whose track has moved
/// further away (or out of the queue) while it waited for its turn is dropped.
const PREWARM_QUEUE_WINDOW: usize = 3;

/// One pre-warm at a time: each runs yt-dlp (and Deno), and parallel runs while music plays are
/// what made playback stutter. Foreground resolves never wait for this gate.
static PREWARM_GATE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Logical URI of the track playing now, kept by the playback ticker. The providers read it to keep
/// that track's cached file out of their cache prune.
#[derive(Clone, Default)]
pub struct PlayingUri(Arc<RwLock<Option<String>>>);

impl PlayingUri {
    /// Records the URI of the track playing now (`None` when nothing plays).
    pub fn note(&self, uri: Option<&str>) {
        if self.0.read_safe().as_deref() != uri {
            *self.0.write_safe() = uri.map(str::to_string);
        }
    }

    /// YouTube video ids of the track playing now: at most one.
    pub fn youtube_ids(&self) -> Vec<String> {
        let uri = self.0.read_safe().clone();
        uri.as_deref()
            .and_then(parse_logical_uri)
            .filter(|(provider_id, _, _)| provider_id == "youtube")
            .map(|(_, _, external_id)| external_id)
            .into_iter()
            .collect()
    }
}

tokio::task_local! {
    /// Set while a pre-warm resolves, so the yt-dlp runner can start its process at background
    /// priority (see [`crate::platform::env::lower_child_priority`]).
    static BACKGROUND_RESOLVE: bool;
}

/// Whether the current task is a background pre-warm rather than a play the listener waits for.
pub fn is_background_resolve() -> bool {
    BACKGROUND_RESOLVE
        .try_with(|background| *background)
        .unwrap_or(false)
}

/// Whether `logical_uri` is still among the next [`PREWARM_QUEUE_WINDOW`] queue items.
fn still_upcoming(state: &AppState, logical_uri: &str) -> bool {
    state.engine.with_queue(|q| {
        q.peek_upcoming(PREWARM_QUEUE_WINDOW)
            .iter()
            .any(|item| item.uri == logical_uri)
    })
}

/// Waits for `future` on a thread that may or may not belong to the runtime.
fn block_on_runtime<F: std::future::Future>(state: &AppState, future: F) -> F::Output {
    if tokio::runtime::Handle::try_current().is_ok() {
        tokio::task::block_in_place(|| state.rt.block_on(future))
    } else {
        state.rt.block_on(future)
    }
}

/// Resolves an `auralune-provider://` logical URI synchronously for `AudioEngine::load_uri`.
pub fn resolve_provider_uri_blocking(
    state: &AppState,
    logical_uri: &str,
) -> Result<ResolvedSourceUri, AudioEngineError> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri).ok_or_else(|| {
        AudioEngineError::Validation(format!("Invalid provider URI: {logical_uri}"))
    })?;
    // Songs of the queue are swapped for their downloads before they are played. This is for one
    // that was playing as a stream when its download finished.
    if let Some(item) = block_on_runtime(state, find_download(&state.db, logical_uri)) {
        tracing::info!(
            external_id = external_id.as_str(),
            "Playing the downloaded file of a stream"
        );
        return Ok(ResolvedSourceUri::from_uri(audio_engine::uri::media_uri(
            &item.uri,
        )));
    }
    let provider = block_on_runtime(state, current_registry(state))
        .get(&provider_id)
        .map_err(|e| AudioEngineError::Validation(e.to_string()))?;

    if provider_id != "youtube"
        && let Some(cached_path) =
            cache_meta::find_any_cached_audio(&state.providers.data_dir, &provider_id, &external_id)
    {
        providers::youtube::cache::touch_cache_file(&cached_path);
        if let Ok(url) = reqwest::Url::from_file_path(&cached_path) {
            let resolved_local = ResolvedStream {
                url: url.to_string(),
                local_path: Some(cached_path.to_string_lossy().into_owned()),
                ..Default::default()
            };
            if let Some(meta) =
                cache_meta::build_cached_track_meta(state, logical_uri, Some(&resolved_local))
            {
                cache_meta::store_provider_track_meta(state, meta);
            }
            cache_meta::spawn_async_track_enrichment(
                state.clone(),
                logical_uri.to_string(),
                Some(resolved_local.clone()),
            );
            return Ok(ResolvedSourceUri::from_uri(resolved_local.url));
        }
    }

    let started = std::time::Instant::now();
    let resolved = block_on_runtime(state, provider.resolve_stream(kind, &external_id));
    tracing::info!(
        provider = provider_id.as_str(),
        external_id = external_id.as_str(),
        ok = resolved.is_ok(),
        local = resolved
            .as_ref()
            .is_ok_and(|s| s.local_path.is_some() && !s.url.starts_with("http")),
        elapsed_ms = started.elapsed().as_millis() as u64,
        "Provider stream resolved for playback"
    );
    // A missing tool keeps its own variant so the UI can offer the External tools fix.
    let stream = resolved.map_err(|e| match e {
        providers::ProviderError::ToolMissing(message) => AudioEngineError::ToolMissing(message),
        // Transport errors quote the signed request URL.
        other => AudioEngineError::Pipeline(domain::redact::redact_urls(&other.to_string())),
    })?;
    if let Some(meta) = cache_meta::build_cached_track_meta(state, logical_uri, Some(&stream)) {
        cache_meta::store_provider_track_meta(state, meta);
    }
    cache_meta::spawn_async_track_enrichment(
        state.clone(),
        logical_uri.to_string(),
        Some(stream.clone()),
    );
    let track_gain = if provider_id == "youtube" {
        loudness::schedule_analysis(&stream);
        loudness::known_track_gain(&stream)
    } else {
        None
    };

    // The engine follows no redirects for a stream with extra headers.
    let stream = block_on_runtime(state, settle_stream_redirects(stream));
    let mut user_agent: Option<String> = None;
    let mut headers = Vec::new();
    for (k, v) in stream.headers {
        if k.eq_ignore_ascii_case("user-agent") {
            user_agent = Some(v);
        } else {
            headers.push((k, v));
        }
    }
    Ok(ResolvedSourceUri {
        uri: stream.url,
        user_agent,
        headers,
        replaygain_track_gain_db: track_gain.map(|(gain_db, _)| gain_db),
        replaygain_track_peak: track_gain.and_then(|(_, peak)| peak),
    })
}

/// Invalidates cached stream state for `auralune-provider://` (e.g. on HTTP 403) so the next
/// resolve switches to a fallback client and fetches a fresh URL.
pub fn invalidate_provider_stream(state: &AppState, logical_uri: &str) {
    let Some((provider_id, kind, external_id)) = parse_logical_uri(logical_uri) else {
        return;
    };
    let task_state = state.clone();
    state.rt.spawn(async move {
        if let Ok(provider) = current_registry(&task_state).await.get(&provider_id) {
            provider.invalidate_stream(kind, &external_id).await;
        }
    });
}

/// Pre-warms `StreamUrlCache` and local metadata/audio cache for a queued `auralune-provider://`
/// URI. Pre-warms run one at a time at background priority, and one whose track is no longer
/// coming up by the time its turn comes is skipped.
pub async fn prewarm_provider_uri(state: &AppState, logical_uri: &str) {
    let Some((provider_id, kind, external_id)) = parse_logical_uri(logical_uri) else {
        return;
    };
    let Ok(_turn) = PREWARM_GATE.acquire().await else {
        return;
    };
    if swap_queued_downloads(&state.db, &state.engine).await {
        persist_queue_state(state);
    }
    if !still_upcoming(state, logical_uri) {
        tracing::debug!(
            provider = provider_id.as_str(),
            external_id = external_id.as_str(),
            "Skipped pre-warm: track is no longer coming up"
        );
        return;
    }
    let registry = current_registry(state).await;
    if let Ok(provider) = registry.get(&provider_id) {
        let started = std::time::Instant::now();
        let result = BACKGROUND_RESOLVE
            .scope(true, provider.resolve_stream(kind, &external_id))
            .await;
        tracing::info!(
            provider = provider_id.as_str(),
            external_id = external_id.as_str(),
            ok = result.is_ok(),
            elapsed_ms = started.elapsed().as_millis() as u64,
            "Provider stream pre-warmed"
        );
        if let Ok(stream) = result {
            if provider_id == "youtube" {
                loudness::schedule_analysis(&stream);
            }
            if let Some(meta) =
                cache_meta::load_cached_track_meta(state, logical_uri, Some(stream.clone())).await
            {
                cache_meta::store_provider_track_meta(state, meta);
            }
            cache_meta::spawn_async_track_enrichment(
                state.clone(),
                logical_uri.to_string(),
                Some(stream),
            );
        }
    }
}
