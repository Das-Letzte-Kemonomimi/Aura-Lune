//! Cache commands for the frontend.

use super::enrichment::needs_enrichment;
use super::*;
use crate::commands::playback::is_provider_uri;

#[tauri::command]
pub async fn search_get_cache_stats(
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    state
        .run_blocking(|state| {
            let (enabled, max_mb) = live_cache_policy(state);
            compute_cache_stats_sync(&state.providers.data_dir, enabled, max_mb)
        })
        .await
}

#[tauri::command]
pub async fn search_update_cache_settings(
    cache_enabled: bool,
    max_cache_mb: u64,
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    let max_mb = max_cache_mb.clamp(64, 65_536);
    let providers = &state.providers;
    providers
        .cache_enabled
        .store(cache_enabled, Ordering::Relaxed);
    providers.cache_max_mb.store(max_mb, Ordering::Relaxed);

    state
        .db
        .set_app_setting(PROVIDER_CACHE_ENABLED_KEY, &cache_enabled.to_string())
        .await?;
    state
        .db
        .set_app_setting(PROVIDER_CACHE_MAX_MB_KEY, &max_mb.to_string())
        .await?;

    let budget_mb = if cache_enabled { max_mb } else { 0 };
    let stats = state
        .run_blocking(move |state| {
            let data_dir = &state.providers.data_dir;
            prune_all_provider_caches_sync(data_dir, max_bytes_for_mb(budget_mb));
            compute_cache_stats_sync(data_dir, cache_enabled, max_mb)
        })
        .await?;
    reload_registry_from_db(&state).await?;
    Ok(stats)
}

#[tauri::command]
pub async fn search_get_queue_provider_meta(
    uris: Vec<String>,
    state: State<'_, AppState>,
) -> Result<HashMap<String, ProviderTrackMeta>, CommandError> {
    let mut found = HashMap::new();
    let mut missing = Vec::new();
    {
        let known = state.providers.track_meta.read_safe();
        for uri in uris.iter().map(|uri| uri.trim()) {
            match known.get(uri) {
                Some(meta) => _ = found.insert(uri.to_string(), meta.clone()),
                None if is_provider_uri(uri) => missing.push(uri.to_string()),
                None => {}
            }
        }
    }
    if !missing.is_empty() {
        let on_disk = state.run_blocking(move |state| {
            let mut on_disk = Vec::with_capacity(missing.len());
            for uri in missing {
                if let Some(meta) = build_cached_track_meta(state, &uri, None) {
                    store_provider_track_meta(state, meta.clone());
                    on_disk.push((uri, meta));
                }
            }
            on_disk
        });
        found.extend(on_disk.await?);
    }
    for (uri, _) in found.iter().filter(|(_, meta)| needs_enrichment(meta)) {
        spawn_async_track_enrichment(state.inner().clone(), uri.clone(), None);
    }
    Ok(found)
}
