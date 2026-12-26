//! Searching and browsing the active provider.

use super::*;
use providers::provider::MusicProvider;
use std::time::Duration;

/// Longest wait for suggestions. They share the request pace of the real search, and a list that
/// comes later than this is of no use.
const SUGGEST_TIMEOUT: Duration = Duration::from_secs(4);
/// Anything longer was pasted, not typed, and needs no completing.
const MAX_SUGGEST_QUERY_CHARS: usize = 200;

pub(super) async fn record_provider_covers(state: &AppState, items: Vec<CatalogItem>) {
    let cache_enabled = state
        .providers
        .cache_enabled
        .load(std::sync::atomic::Ordering::Relaxed);
    let data_dir = state.providers.data_dir.clone();
    let st = state.clone();
    let _ = tokio::task::spawn_blocking(move || {
        for item in &items {
            let logical_uri = build_logical_uri(&item.provider_id, item.kind, &item.id);
            let raw_cover = item
                .cover_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let effective_cover = cache_meta::effective_provider_cover_url(
                &item.provider_id,
                item.kind,
                &item.id,
                raw_cover,
            );
            if cache_enabled && item.kind == CatalogItemKind::Track {
                cache_meta::update_any_sidecar_meta(&data_dir, &item.provider_id, &item.id, |sc| {
                    if sc.title.is_none() && !item.title.trim().is_empty() {
                        sc.title = Some(item.title.clone());
                    }
                    if sc.artist.is_none() {
                        sc.artist = item.subtitle.clone();
                    }
                    if sc.album.is_none() {
                        sc.album = item.album.clone();
                    }
                    if sc.duration_ms.is_none() {
                        sc.duration_ms = item.duration_ms;
                    }
                    if let Some(c) = effective_cover.as_deref().or(raw_cover)
                        && sc.cover_url.is_none()
                    {
                        sc.cover_url = Some(c.to_string());
                    }
                });
            }
            let meta = cache_meta::build_cached_track_meta(&st, &logical_uri, None)
                .map(|mut m| {
                    if m.title.is_none() {
                        m.title = Some(item.title.clone());
                    }
                    if m.artist.is_none() {
                        m.artist = item.subtitle.clone();
                    }
                    if m.album.is_none() {
                        m.album = item.album.clone();
                    }
                    if m.duration_ms.is_none() {
                        m.duration_ms = item.duration_ms;
                    }
                    if effective_cover.is_some() {
                        m.cover_url = effective_cover.clone();
                    }
                    m
                })
                .unwrap_or(providers::ProviderTrackMeta {
                    uri: logical_uri.clone(),
                    provider_id: item.provider_id.clone(),
                    title: Some(item.title.clone()),
                    artist: item.subtitle.clone(),
                    album: item.album.clone(),
                    duration_ms: item.duration_ms,
                    cover_url: effective_cover,
                    quality_label: providers::format_provider_quality_label(
                        &item.provider_id,
                        None,
                        None,
                        None,
                    ),
                    ..Default::default()
                });
            cache_meta::store_provider_track_meta(&st, meta);
        }
    })
    .await;
}

#[tauri::command]
pub async fn search_browse_categories(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BrowseCategory>, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(provider.browse_categories().await?)
}

#[tauri::command]
pub async fn search_fetch_category_covers(
    provider_id: String,
    categories: Vec<BrowseCategory>,
    state: State<'_, AppState>,
) -> Result<HashMap<String, String>, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(provider.resolve_category_covers(&categories).await)
}

#[tauri::command]
pub async fn search_browse_category_detail(
    provider_id: String,
    category_id: String,
    params: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<BrowseSection>, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(provider
        .browse_category_items(&category_id, params.as_deref())
        .await?)
}

#[tauri::command]
pub async fn search_get_user_library(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BrowseSection>, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(provider.get_user_library().await?)
}

#[tauri::command]
pub async fn search_clear_stream_cache(state: State<'_, AppState>) -> Result<u64, CommandError> {
    let registry = current_registry(&state).await;
    let mut freed = 0_u64;
    for provider in registry.all_providers() {
        freed = freed.saturating_add(provider.clear_stream_cache().await?);
    }
    let dir = state.providers.data_dir.clone();
    let extra =
        tokio::task::spawn_blocking(move || cache_meta::clear_all_provider_caches_sync(&dir))
            .await
            .unwrap_or(0);
    {
        let mut meta = state.providers.track_meta.write_safe();
        for entry in meta.values_mut() {
            entry.is_cached = false;
        }
    }
    state.providers.covers.write_safe().clear();
    Ok(freed.saturating_add(extra))
}

#[tauri::command]
pub async fn search_query(
    provider_id: String,
    query: String,
    kind: Option<CatalogItemKind>,
    limit: Option<usize>,
    cursor: Option<String>,
    state: State<'_, AppState>,
) -> Result<SearchResults, CommandError> {
    let trimmed = query.trim().to_string();
    if trimmed.is_empty() {
        return Err(CommandError::validation("Search query must not be empty."));
    }
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    let page = provider
        .search(&trimmed, kind, limit.unwrap_or(25), cursor.as_deref())
        .await?;
    Ok(SearchResults {
        provider_id: provider.id().to_string(),
        query: trimmed,
        items: page.items,
        next_cursor: page.next_cursor,
    })
}

/// The provider's suggestions for `query`, or none when it takes longer than `wait`. Giving up
/// also ends the provider's retries. The query is typed text and is never logged.
async fn suggestions_within(
    provider: &dyn MusicProvider,
    query: &str,
    wait: Duration,
) -> Result<Vec<String>, ProviderError> {
    let trimmed = query.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_SUGGEST_QUERY_CHARS {
        return Ok(Vec::new());
    }
    tokio::time::timeout(wait, provider.suggest(trimmed))
        .await
        .unwrap_or_else(|_| Ok(Vec::new()))
}

#[tauri::command]
pub async fn search_suggest(
    provider_id: String,
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(suggestions_within(provider.as_ref(), &query, SUGGEST_TIMEOUT).await?)
}

#[tauri::command]
pub async fn search_get_collection(
    provider_id: String,
    kind: CatalogItemKind,
    item_id: String,
    params: Option<String>,
    state: State<'_, AppState>,
) -> Result<CollectionDetail, CommandError> {
    let registry = current_registry(&state).await;
    let provider = registry.get(&provider_id)?;
    Ok(provider
        .get_collection_tracks(kind, &item_id, params.as_deref())
        .await?)
}

#[cfg(test)]
#[path = "browse_test.rs"]
mod tests;
