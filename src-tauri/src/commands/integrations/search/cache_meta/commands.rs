//! Cache commands for the frontend.

use super::*;

#[tauri::command]
pub async fn search_get_cache_stats(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    let (enabled, max_mb) = live_cache_policy(&state);
    let stats =
        tokio::task::spawn_blocking(move || compute_cache_stats_sync(&data_dir, enabled, max_mb))
            .await
            .map_err(|e| CommandError::internal(format!("Cache stats task failed: {e}")))?;
    Ok(stats)
}

#[tauri::command]
pub async fn search_update_cache_settings(
    cache_enabled: bool,
    max_cache_mb: u64,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    let clamped_mb = max_cache_mb.clamp(64, 65_536);
    state
        .providers
        .cache_enabled
        .store(cache_enabled, Ordering::Relaxed);
    state
        .providers
        .cache_max_mb
        .store(clamped_mb, Ordering::Relaxed);
    state
        .db
        .set_app_setting(
            PROVIDER_CACHE_ENABLED_KEY,
            if cache_enabled { "true" } else { "false" },
        )
        .await?;
    state
        .db
        .set_app_setting(PROVIDER_CACHE_MAX_MB_KEY, &clamped_mb.to_string())
        .await?;

    let data_dir = app.path().app_data_dir()?;
    let prune_dir = data_dir.clone();
    let max_bytes = if cache_enabled {
        max_bytes_for_mb(clamped_mb)
    } else {
        0
    };
    let stats = tokio::task::spawn_blocking(move || {
        prune_all_provider_caches_sync(&prune_dir, max_bytes);
        compute_cache_stats_sync(&prune_dir, cache_enabled, clamped_mb)
    })
    .await
    .map_err(|e| CommandError::internal(format!("Cache prune task failed: {e}")))?;

    reload_registry_from_db(&state, &data_dir).await?;
    Ok(stats)
}

#[tauri::command]
pub async fn search_get_queue_provider_meta(
    uris: Vec<String>,
    state: State<'_, AppState>,
) -> Result<HashMap<String, ProviderTrackMeta>, CommandError> {
    let mut out = HashMap::new();
    let mut missing = Vec::new();
    {
        let known = state.providers.track_meta.read_safe();
        for raw in uris {
            let uri = raw.trim();
            if !uri.starts_with("auralune-provider://") {
                continue;
            }
            if let Some(cached) = known.get(uri) {
                out.insert(uri.to_string(), cached.clone());
                if cached.album.is_none() || cached.duration_ms.unwrap_or(0) == 0 {
                    spawn_async_track_enrichment(state.inner().clone(), uri.to_string(), None);
                }
            } else {
                missing.push(uri.to_string());
            }
        }
    }
    if missing.is_empty() {
        return Ok(out);
    }

    let st = state.inner().clone();
    let disk_entries = tokio::task::spawn_blocking(move || {
        let mut resolved = Vec::with_capacity(missing.len());
        for uri in missing {
            if let Some(meta) = build_cached_track_meta(&st, &uri, None) {
                store_provider_track_meta(&st, meta.clone());
                resolved.push((uri, meta));
            }
        }
        resolved
    })
    .await
    .map_err(|e| CommandError::internal(format!("Queue meta lookup failed: {e}")))?;

    for (uri, meta) in disk_entries {
        let needs_bg = meta.album.is_none() || meta.duration_ms.unwrap_or(0) == 0;
        out.insert(uri.clone(), meta);
        if needs_bg {
            spawn_async_track_enrichment(state.inner().clone(), uri, None);
        }
    }
    Ok(out)
}
