//! Stream URI resolution, invalidation, and pre-warming for `auralune-provider://` tracks.

use super::{cache_meta, current_registry};
use crate::AppState;
use audio_engine::{AudioEngineError, ResolvedSourceUri};
use providers::{parse_logical_uri, ResolvedStream};

/// Resolves an `auralune-provider://` logical URI synchronously for `AudioEngine::load_uri`.
pub fn resolve_provider_uri_blocking(
    state: &AppState,
    logical_uri: &str,
) -> Result<ResolvedSourceUri, AudioEngineError> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri).ok_or_else(|| {
        AudioEngineError::Validation(format!("Invalid provider URI: {logical_uri}"))
    })?;
    let registry = current_registry(state);
    let provider = registry
        .get(&provider_id)
        .map_err(|e| AudioEngineError::Validation(e.to_string()))?;

    if provider_id != "youtube" {
        if let Some(cached_path) =
            cache_meta::find_any_cached_audio(&state.provider_data_dir, &provider_id, &external_id)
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
    }

    let started = std::time::Instant::now();
    let fut = provider.resolve_stream(kind, &external_id);
    let resolved = if tokio::runtime::Handle::try_current().is_ok() {
        tokio::task::block_in_place(|| state.rt.block_on(fut))
    } else {
        state.rt.block_on(fut)
    };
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
        other => AudioEngineError::Pipeline(other.to_string()),
    })?;
    if let Some(meta) = cache_meta::build_cached_track_meta(state, logical_uri, Some(&stream)) {
        cache_meta::store_provider_track_meta(state, meta);
    }
    cache_meta::spawn_async_track_enrichment(
        state.clone(),
        logical_uri.to_string(),
        Some(stream.clone()),
    );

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
    })
}

/// Invalidates cached stream state for `auralune-provider://` (e.g. on HTTP 403) so the next
/// resolve switches to a fallback client and fetches a fresh URL.
pub fn invalidate_provider_stream(state: &AppState, logical_uri: &str) {
    let Some((provider_id, kind, external_id)) = parse_logical_uri(logical_uri) else {
        return;
    };
    let registry = current_registry(state);
    if let Ok(provider) = registry.get(&provider_id) {
        state.rt.spawn(async move {
            provider.invalidate_stream(kind, &external_id).await;
        });
    }
}

/// Pre-warms `StreamUrlCache` and local metadata/audio cache asynchronously for a queued `auralune-provider://` URI.
pub async fn prewarm_provider_uri(state: &AppState, logical_uri: &str) {
    let Some((provider_id, kind, external_id)) = parse_logical_uri(logical_uri) else {
        return;
    };
    let registry = current_registry(state);
    if let Ok(provider) = registry.get(&provider_id) {
        let started = std::time::Instant::now();
        let result = provider.resolve_stream(kind, &external_id).await;
        tracing::info!(
            provider = provider_id.as_str(),
            external_id = external_id.as_str(),
            ok = result.is_ok(),
            elapsed_ms = started.elapsed().as_millis() as u64,
            "Provider stream pre-warmed"
        );
        if let Ok(stream) = result {
            if let Some(meta) =
                cache_meta::build_cached_track_meta(state, logical_uri, Some(&stream))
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
