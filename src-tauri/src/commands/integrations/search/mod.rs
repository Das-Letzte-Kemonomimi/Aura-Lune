//! Tauri IPC commands for extensible streaming & self-hosted search providers (YouTube Music, Navidrome, Jellyfin).

pub mod auth;
pub mod auth_browser;
pub mod cache_meta;
pub mod loudness;
pub mod resolution;
pub mod secrets;
pub mod server_sync;

pub(crate) use auth::persist_verified_youtube_session;
pub use auth::{
    search_configure_jellyfin, search_configure_navidrome, search_provider_sign_out,
    search_sign_in_youtube,
};
pub use auth_browser::{search_import_youtube_browser_cookies, search_open_youtube_auth_browser};
pub use cache_meta::{
    search_get_cache_stats, search_get_queue_provider_meta, search_update_cache_settings,
};
pub use resolution::{
    invalidate_provider_stream, note_playing_uri, prewarm_provider_uri,
    resolve_provider_uri_blocking,
};
pub use server_sync::*;

use super::super::error::CommandError;
use super::super::playback::{clear_radio_state, sync_mpris_from_queue_item};
use super::super::queue::{new_queue_item_id, persist_queue_state};
use crate::AppState;
use async_trait::async_trait;
use domain::queue::{QueueItem, QueueMutationAck};
use providers::youtube::{
    detect_ytdlp_tool_limitation, run_ytdlp_command, StreamQuality, YtDlpRequest, YtDlpRunner,
};
use providers::{
    build_logical_uri, BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind,
    CollectionDetail, JellyfinConfig, NavidromeConfig, ProviderError, ProviderLimitation,
    ProviderRegistry, ProviderStatus, ResolvedStream, SearchResults, YouTubeConfig,
    DEFAULT_PROVIDER_ID,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{Manager, State};

pub const SEARCH_ACTIVE_PROVIDER_KEY: &str = "search_active_provider";
pub const SEARCH_ENABLED_PROVIDERS_KEY: &str = "search_enabled_providers";
pub const YOUTUBE_COOKIE_KEY: &str = "youtube_session_cookie";
pub const YOUTUBE_ACCOUNT_LABEL_KEY: &str = "youtube_account_label";
/// `best` (default) | `balanced` | `data_saver` (see [`StreamQuality`]).
pub const YOUTUBE_STREAM_QUALITY_KEY: &str = "youtube_stream_quality";
pub const NAVIDROME_URL_KEY: &str = "navidrome_server_url";
pub const NAVIDROME_USER_KEY: &str = "navidrome_username";
pub const NAVIDROME_PASS_KEY: &str = "navidrome_password";
pub const JELLYFIN_URL_KEY: &str = "jellyfin_server_url";
pub const JELLYFIN_USER_KEY: &str = "jellyfin_username";
pub const JELLYFIN_USER_ID_KEY: &str = "jellyfin_user_id";
pub const JELLYFIN_TOKEN_KEY: &str = "jellyfin_access_token";

pub const PROVIDER_SECRET_KEYS: [&str; 3] =
    [YOUTUBE_COOKIE_KEY, NAVIDROME_PASS_KEY, JELLYFIN_TOKEN_KEY];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueInsertMode {
    PlayNext,
    Append,
}

/// What starting playback from Search does to the queue (the "Playback Queue Behavior" setting).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchPlayMode {
    /// The items become the queue.
    #[default]
    Replace,
    /// The items are added to the end of the queue.
    Append,
    /// Only the chosen item plays; the queue is left alone.
    Single,
}

struct HostYtDlpRunner;

#[async_trait]
impl YtDlpRunner for HostYtDlpRunner {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError> {
        let mut cmd = crate::setup::ytdlp_tokio_command();
        if resolution::is_background_resolve() {
            crate::setup::lower_child_priority(&mut cmd);
        }
        run_ytdlp_command(cmd, request).await
    }
}

pub fn youtube_cookies_file(data_dir: &Path) -> PathBuf {
    data_dir
        .join("providers")
        .join("youtube")
        .join("cookies.txt")
}

static TOOL_LIMITATION_CACHE: std::sync::RwLock<Option<Option<ProviderLimitation>>> =
    std::sync::RwLock::new(None);

fn compute_youtube_tool_limitation() -> Option<ProviderLimitation> {
    let launch = crate::setup::current_ytdlp_launch();
    let has_ytdlp = launch
        .executable
        .as_deref()
        .is_some_and(crate::setup::is_executable_file);
    detect_ytdlp_tool_limitation(has_ytdlp, launch.js_runtime.is_some())
}

/// Recomputes and stores YouTube external-tool warnings (`yt-dlp` / JS runtime) after runtime updates.
pub fn refresh_youtube_tool_limitation() -> Option<ProviderLimitation> {
    let computed = compute_youtube_tool_limitation();
    if let Ok(mut guard) = TOOL_LIMITATION_CACHE.write() {
        *guard = Some(computed.clone());
    }
    computed
}

fn cached_youtube_tool_limitation() -> Option<ProviderLimitation> {
    if let Ok(guard) = TOOL_LIMITATION_CACHE.read() {
        if let Some(ref existing) = *guard {
            return existing.clone();
        }
    }
    refresh_youtube_tool_limitation()
}

/// Builds a fresh `ProviderRegistry` from persisted `app_settings` and `app_data_dir`.
pub fn build_provider_registry(
    settings: &HashMap<String, String>,
    data_dir: &Path,
) -> Arc<ProviderRegistry> {
    build_provider_registry_with_innertube(settings, data_dir, None)
}

/// Builds a fresh `ProviderRegistry` while optionally sharing an existing `InnerTubeClient`
/// so YouTube guest bootstrap (`VisitorData`, API key) survives registry reloads.
pub fn build_provider_registry_with_innertube(
    settings: &HashMap<String, String>,
    data_dir: &Path,
    shared_innertube: Option<Arc<providers::youtube::innertube::InnerTubeClient>>,
) -> Arc<ProviderRegistry> {
    let cookie = settings
        .get(YOUTUBE_COOKIE_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let account_label = settings
        .get(YOUTUBE_ACCOUNT_LABEL_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let cookies_path = youtube_cookies_file(data_dir);
    if let Some(ref raw_cookie) = cookie {
        if !cookies_path.exists() {
            let _ = auth::write_private_cookie_file(&cookies_path, raw_cookie);
        }
    }

    let (cache_enabled, cache_max_mb) = cache_meta::parse_cache_policy(settings);
    let browse_cache_dir = cache_meta::remote_audio_cache_dir(data_dir);
    let yt_config = YouTubeConfig {
        session_cookie: cookie,
        account_label,
        cookies_file_path: Some(cookies_path),
        stream_cache_dir: Some(cache_meta::youtube_streams_dir(data_dir)),
        browse_cache_dir: Some(browse_cache_dir.clone()),
        shared_innertube,
        ytdlp_runner: Some(Arc::new(HostYtDlpRunner)),
        tool_limitation: cached_youtube_tool_limitation(),
        cache_enabled,
        cache_max_bytes: cache_meta::max_bytes_for_mb(cache_max_mb),
        stream_quality: settings
            .get(YOUTUBE_STREAM_QUALITY_KEY)
            .map(|raw| StreamQuality::from_setting(raw))
            .unwrap_or_default(),
        playing_ids: Some(Arc::new(resolution::playing_youtube_ids)),
    };
    let nav_config = NavidromeConfig {
        server_url: settings.get(NAVIDROME_URL_KEY).cloned().unwrap_or_default(),
        username: settings
            .get(NAVIDROME_USER_KEY)
            .cloned()
            .unwrap_or_default(),
        password: settings
            .get(NAVIDROME_PASS_KEY)
            .cloned()
            .unwrap_or_default(),
    };
    let jellyfin_config = JellyfinConfig {
        server_url: settings.get(JELLYFIN_URL_KEY).cloned().unwrap_or_default(),
        username: settings.get(JELLYFIN_USER_KEY).cloned().unwrap_or_default(),
        user_id: settings
            .get(JELLYFIN_USER_ID_KEY)
            .cloned()
            .unwrap_or_default(),
        access_token: settings
            .get(JELLYFIN_TOKEN_KEY)
            .cloned()
            .unwrap_or_default(),
    };
    Arc::new(ProviderRegistry::with_browse_cache(
        yt_config,
        nav_config,
        jellyfin_config,
        Some(browse_cache_dir),
        cache_enabled,
    ))
}

/// Stores the YouTube stream quality and rebuilds the providers so the next download uses it.
/// Cached files below the new tier are downloaded again when they are next played.
#[tauri::command]
pub async fn search_set_youtube_quality(
    quality: StreamQuality,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .set_app_setting(YOUTUBE_STREAM_QUALITY_KEY, quality.as_str())
        .await?;
    let data_dir = app.path().app_data_dir()?;
    reload_registry_from_db(&state, &data_dir).await
}

pub async fn reload_registry_from_db(
    state: &AppState,
    data_dir: &Path,
) -> Result<(), CommandError> {
    let mut settings = state.db.list_app_settings().await?;
    secrets::hydrate_and_migrate_provider_secrets(
        &state.db,
        data_dir,
        &mut settings,
        &PROVIDER_SECRET_KEYS,
    )
    .await;
    let (cache_enabled, cache_max_mb) = cache_meta::parse_cache_policy(&settings);
    state
        .provider_cache_enabled
        .store(cache_enabled, std::sync::atomic::Ordering::Relaxed);
    state
        .provider_cache_max_mb
        .store(cache_max_mb, std::sync::atomic::Ordering::Relaxed);
    let next = build_provider_registry_with_innertube(
        &settings,
        data_dir,
        Some(Arc::clone(&state.youtube_innertube)),
    );
    if let Ok(mut guard) = state.providers.write() {
        *guard = next;
    }
    Ok(())
}

pub(crate) fn provider_by_id(
    state: &AppState,
    provider_id: &str,
) -> Option<Arc<dyn providers::MusicProvider>> {
    current_registry(state).get(provider_id).ok()
}

pub(super) fn current_registry(state: &AppState) -> Arc<ProviderRegistry> {
    state
        .providers
        .read()
        .map(|g| Arc::clone(&g))
        .unwrap_or_else(|e| Arc::clone(&e.into_inner()))
}

pub(super) fn current_active_provider_id(state: &AppState) -> String {
    state
        .active_search_provider
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| DEFAULT_PROVIDER_ID.to_string())
}

pub(super) fn current_enabled_providers(state: &AppState) -> Vec<String> {
    state
        .enabled_search_providers
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| vec![DEFAULT_PROVIDER_ID.to_string()])
}

/// Resolves enabled provider IDs from `app_settings` (defaults to YouTube + any already signed-in server).
pub fn resolve_enabled_providers(
    settings: &HashMap<String, String>,
    registry: &ProviderRegistry,
) -> Vec<String> {
    if let Some(raw_json) = settings.get(SEARCH_ENABLED_PROVIDERS_KEY) {
        if let Ok(parsed) = serde_json::from_str::<Vec<String>>(raw_json) {
            let mut out = Vec::new();
            for id in parsed {
                let clean = id.trim();
                if registry.get(clean).is_ok() && !out.iter().any(|existing| existing == clean) {
                    out.push(clean.to_string());
                }
            }
            return out;
        }
    }

    let mut defaults = vec![DEFAULT_PROVIDER_ID.to_string()];
    for status in registry.list_statuses(DEFAULT_PROVIDER_ID) {
        if status.id != DEFAULT_PROVIDER_ID
            && matches!(
                status.auth_status,
                providers::ProviderAuthStatus::SignedIn { .. }
            )
        {
            defaults.push(status.id);
        }
    }
    defaults
}

/// Picks an active provider that is present in `enabled_ids`, falling back to the first enabled one.
pub fn pick_effective_active_provider(stored_active: &str, enabled_ids: &[String]) -> String {
    let trimmed = stored_active.trim();
    if !trimmed.is_empty() && enabled_ids.iter().any(|id| id == trimmed) {
        return trimmed.to_string();
    }
    enabled_ids.first().cloned().unwrap_or_default()
}

async fn persist_enabled_providers(
    state: &AppState,
    enabled_ids: &[String],
) -> Result<(), CommandError> {
    let serialized = serde_json::to_string(enabled_ids).map_err(|e| {
        CommandError::internal(format!("Failed to serialize enabled providers: {e}"))
    })?;
    state
        .db
        .set_app_setting(SEARCH_ENABLED_PROVIDERS_KEY, &serialized)
        .await?;
    Ok(())
}

static PROVIDER_SETTINGS_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> =
    std::sync::OnceLock::new();

pub(super) fn provider_settings_lock() -> &'static tokio::sync::Mutex<()> {
    PROVIDER_SETTINGS_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

async fn ensure_provider_enabled_locked(
    state: &AppState,
    provider_id: &str,
) -> Result<(), CommandError> {
    let mut updated = current_enabled_providers(state);
    if updated.iter().any(|id| id == provider_id) {
        return Ok(());
    }
    updated.push(provider_id.to_string());
    persist_enabled_providers(state, &updated).await?;
    if let Ok(mut guard) = state.enabled_search_providers.write() {
        *guard = updated;
    }
    Ok(())
}

async fn record_provider_covers(state: &AppState, items: Vec<CatalogItem>) {
    let cache_enabled = state
        .provider_cache_enabled
        .load(std::sync::atomic::Ordering::Relaxed);
    let data_dir = state.provider_data_dir.clone();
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
                    if let Some(c) = effective_cover.as_deref().or(raw_cover) {
                        if sc.cover_url.is_none() {
                            sc.cover_url = Some(c.to_string());
                        }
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

fn catalog_items_to_queue_items(
    items: &[CatalogItem],
    registry: &ProviderRegistry,
) -> Result<Vec<QueueItem>, CommandError> {
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if item.kind == CatalogItemKind::Artist {
            return Err(CommandError::validation(
                "Open an artist to pick a playable track or album.",
            ));
        }
        let uri = build_logical_uri(&item.provider_id, item.kind, &item.id);
        let provider_fallback = registry
            .get(&item.provider_id)
            .map(|p| p.display_name())
            .unwrap_or("YouTube Music");
        let artist = item
            .subtitle
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(provider_fallback)
            .to_string();
        out.push(QueueItem {
            id: new_queue_item_id("provider"),
            track_id: None,
            uri,
            title: item.title.clone(),
            artist,
            album: item.album.clone(),
            duration_ms: item.duration_ms.unwrap_or(0),
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn search_providers_list(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderStatus>, CommandError> {
    let registry = current_registry(&state);
    let active = current_active_provider_id(&state);
    let enabled = current_enabled_providers(&state);
    Ok(registry.list_statuses_with_enabled(&active, &enabled))
}

#[tauri::command]
pub async fn search_set_active_provider(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    let _settings_guard = provider_settings_lock().lock().await;
    let registry = current_registry(&state);
    let target = registry.get(&provider_id)?;
    let id = target.id().to_string();
    let enabled = current_enabled_providers(&state);
    if !enabled.iter().any(|entry| entry == &id) {
        return Err(CommandError::validation(
            "Enable this provider before selecting it.",
        ));
    }

    state
        .db
        .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, &id)
        .await?;
    if let Ok(mut guard) = state.active_search_provider.write() {
        *guard = id.clone();
    }

    registry
        .list_statuses_with_enabled(&id, &enabled)
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| CommandError::not_found(format!("Unknown provider: {id}")))
}

#[tauri::command]
pub async fn search_set_provider_enabled(
    provider_id: String,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<Vec<ProviderStatus>, CommandError> {
    let _settings_guard = provider_settings_lock().lock().await;
    let registry = current_registry(&state);
    let target = registry.get(&provider_id)?;
    let id = target.id().to_string();

    let mut next_enabled = current_enabled_providers(&state);
    if enabled {
        if !next_enabled.iter().any(|entry| entry == &id) {
            next_enabled.push(id.clone());
        }
    } else {
        next_enabled.retain(|entry| entry != &id);
    }

    persist_enabled_providers(&state, &next_enabled).await?;
    if let Ok(mut guard) = state.enabled_search_providers.write() {
        *guard = next_enabled.clone();
    }

    let current_active = current_active_provider_id(&state);
    let next_active = pick_effective_active_provider(&current_active, &next_enabled);
    if next_active != current_active {
        state
            .db
            .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, &next_active)
            .await?;
        if let Ok(mut guard) = state.active_search_provider.write() {
            *guard = next_active.clone();
        }
    }

    Ok(registry.list_statuses_with_enabled(&next_active, &next_enabled))
}

#[tauri::command]
pub async fn search_browse_categories(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BrowseCategory>, CommandError> {
    let registry = current_registry(&state);
    let provider = registry.get(&provider_id)?;
    Ok(provider.browse_categories().await?)
}

#[tauri::command]
pub async fn search_fetch_category_covers(
    provider_id: String,
    categories: Vec<BrowseCategory>,
    state: State<'_, AppState>,
) -> Result<HashMap<String, String>, CommandError> {
    let registry = current_registry(&state);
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
    let registry = current_registry(&state);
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
    let registry = current_registry(&state);
    let provider = registry.get(&provider_id)?;
    Ok(provider.get_user_library().await?)
}

#[tauri::command]
pub async fn search_clear_stream_cache(state: State<'_, AppState>) -> Result<u64, CommandError> {
    let registry = current_registry(&state);
    let mut freed = 0_u64;
    for provider in registry.all_providers() {
        freed = freed.saturating_add(provider.clear_stream_cache().await?);
    }
    let dir = state.provider_data_dir.clone();
    let extra =
        tokio::task::spawn_blocking(move || cache_meta::clear_all_provider_caches_sync(&dir))
            .await
            .unwrap_or(0);
    if let Ok(mut meta) = state.provider_track_meta.write() {
        for entry in meta.values_mut() {
            entry.is_cached = false;
        }
    }
    if let Ok(mut covers) = state.provider_covers.write() {
        covers.clear();
    }
    Ok(freed.saturating_add(extra))
}

#[tauri::command]
pub async fn search_query(
    provider_id: String,
    query: String,
    kind: Option<CatalogItemKind>,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<SearchResults, CommandError> {
    let trimmed = query.trim().to_string();
    if trimmed.is_empty() {
        return Err(CommandError::validation("Search query must not be empty."));
    }
    let registry = current_registry(&state);
    let provider = registry.get(&provider_id)?;
    let items = provider.search(&trimmed, kind, limit.unwrap_or(25)).await?;
    Ok(SearchResults {
        provider_id: provider.id().to_string(),
        query: trimmed,
        items,
    })
}

#[tauri::command]
pub async fn search_get_collection(
    provider_id: String,
    kind: CatalogItemKind,
    item_id: String,
    params: Option<String>,
    state: State<'_, AppState>,
) -> Result<CollectionDetail, CommandError> {
    let registry = current_registry(&state);
    let provider = registry.get(&provider_id)?;
    Ok(provider
        .get_collection_tracks(kind, &item_id, params.as_deref())
        .await?)
}

async fn expand_catalog_items_for_queue(
    registry: &ProviderRegistry,
    items: Vec<CatalogItem>,
) -> Result<Vec<CatalogItem>, CommandError> {
    let mut expanded = Vec::with_capacity(items.len());
    for item in items {
        match item.kind {
            CatalogItemKind::Track => expanded.push(item),
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                let provider = registry.get(&item.provider_id)?;
                let detail = provider
                    .get_collection_tracks(item.kind, &item.id, item.browse_params.as_deref())
                    .await?;
                let playable: Vec<CatalogItem> = detail
                    .tracks
                    .into_iter()
                    .filter(|t| t.kind == CatalogItemKind::Track)
                    .collect();
                if playable.is_empty() {
                    return Err(CommandError::not_found(format!(
                        "'{}' does not contain any playable tracks.",
                        item.title
                    )));
                }
                expanded.extend(playable);
            }
            CatalogItemKind::Artist => {
                return Err(CommandError::validation(
                    "Open an artist to pick a playable track or album.",
                ));
            }
        }
    }
    Ok(expanded)
}

#[tauri::command]
pub async fn search_play_items(
    items: Vec<CatalogItem>,
    start_index: Option<usize>,
    mode: Option<SearchPlayMode>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    if items.is_empty() {
        return Err(CommandError::validation("No items provided to play."));
    }
    let registry = current_registry(&state);
    let expanded = expand_catalog_items_for_queue(&registry, items).await?;
    let queue_items = catalog_items_to_queue_items(&expanded, &registry)?;
    record_provider_covers(&state, expanded).await;

    let start = start_index
        .unwrap_or(0)
        .min(queue_items.len().saturating_sub(1));
    // Upcoming items are pre-warmed by the playback ticker once this track has played a moment
    // (`maybe_prewarm_next_provider_track`), not here, where it would compete with its start.
    let state_clone = state.inner().clone();
    let active = tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        clear_radio_state(&state_clone);
        let engine = &state_clone.engine;
        let active = match mode.unwrap_or_default() {
            SearchPlayMode::Replace => engine.set_queue(queue_items, Some(start))?,
            SearchPlayMode::Append => engine.append_and_play(queue_items, start, None)?,
            SearchPlayMode::Single => match queue_items.into_iter().nth(start) {
                Some(item) => engine.play_single(item)?,
                None => None,
            },
        };
        if let Some(ref item) = active {
            sync_mpris_from_queue_item(item, &state_clone);
        }
        persist_queue_state(&state_clone);
        Ok(active)
    })
    .await??;

    Ok(active)
}

#[tauri::command]
pub async fn search_queue_items(
    items: Vec<CatalogItem>,
    mode: QueueInsertMode,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    if items.is_empty() {
        return Err(CommandError::validation("No items provided to queue."));
    }
    let registry = current_registry(&state);
    let expanded = expand_catalog_items_for_queue(&registry, items).await?;
    let queue_items = catalog_items_to_queue_items(&expanded, &registry)?;
    record_provider_covers(&state, expanded).await;

    let state_clone = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        let ack = match mode {
            QueueInsertMode::PlayNext => {
                let mut last_ack = state_clone.engine.queue_ack();
                for item in queue_items.into_iter().rev() {
                    last_ack = state_clone.engine.add_next_to_queue(item);
                }
                last_ack
            }
            QueueInsertMode::Append => {
                state_clone.engine.extend_queue(queue_items);
                state_clone.engine.queue_ack()
            }
        };
        persist_queue_state(&state_clone);
        Ok(ack)
    })
    .await?
}
