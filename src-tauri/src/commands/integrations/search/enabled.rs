//! Which providers are on, and which one is active.

use super::*;
use providers::ProviderAuthStatus;

/// Stores the YouTube stream quality and rebuilds the providers so the next download uses it.
/// Cached files below the new tier are downloaded again when they are next played.
#[tauri::command]
pub async fn search_set_youtube_quality(
    quality: StreamQuality,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .set_app_setting(YOUTUBE_STREAM_QUALITY_KEY, quality.as_str())
        .await?;
    reload_registry_from_db(&state).await
}

/// Resolves enabled provider IDs from `app_settings` (defaults to YouTube + any already signed-in server).
pub fn resolve_enabled_providers(
    settings: &HashMap<String, String>,
    registry: &ProviderRegistry,
) -> Vec<String> {
    if let Some(raw_json) = settings.get(SEARCH_ENABLED_PROVIDERS_KEY)
        && let Ok(parsed) = serde_json::from_str::<Vec<String>>(raw_json)
    {
        let mut out = Vec::new();
        for id in parsed {
            let clean = id.trim();
            if registry.get(clean).is_ok() && !out.iter().any(|existing| existing == clean) {
                out.push(clean.to_string());
            }
        }
        return out;
    }

    let signed_in = registry
        .all_providers()
        .into_iter()
        .filter(|provider| provider.id() != DEFAULT_PROVIDER_ID)
        .filter(|provider| matches!(provider.auth_status(), ProviderAuthStatus::SignedIn { .. }))
        .map(|provider| provider.id().to_string());
    std::iter::once(DEFAULT_PROVIDER_ID.to_string())
        .chain(signed_in)
        .collect()
}

/// Picks an active provider that is present in `enabled_ids`, falling back to the first enabled one.
pub fn pick_effective_active_provider(stored_active: &str, enabled_ids: &[String]) -> String {
    let trimmed = stored_active.trim();
    if !trimmed.is_empty() && enabled_ids.iter().any(|id| id == trimmed) {
        return trimmed.to_string();
    }
    enabled_ids.first().cloned().unwrap_or_default()
}

/// Saves and applies the enabled providers. The caller holds the settings lock.
async fn set_enabled_providers(state: &AppState, ids: Vec<String>) -> Result<(), CommandError> {
    let saved = serde_json::to_string(&ids)?;
    state
        .db
        .set_app_setting(SEARCH_ENABLED_PROVIDERS_KEY, &saved)
        .await?;
    *state.providers.enabled.write_safe() = ids;
    Ok(())
}

/// Saves and applies the active provider. The caller holds the settings lock.
pub(super) async fn set_active_provider(state: &AppState, id: &str) -> Result<(), CommandError> {
    state
        .db
        .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, id)
        .await?;
    *state.providers.active.write_safe() = id.to_string();
    Ok(())
}

/// Every provider as the page shows it.
pub(super) async fn provider_statuses(state: &AppState) -> Vec<ProviderStatus> {
    let registry = current_registry(state).await;
    let active = state.providers.active.read_safe().clone();
    let enabled = current_enabled_providers(state);
    registry.list_statuses_with_enabled(&active, &enabled)
}

pub(super) async fn provider_status(
    state: &AppState,
    id: &str,
) -> Result<ProviderStatus, CommandError> {
    let mut statuses = provider_statuses(state).await.into_iter();
    statuses
        .find(|status| status.id == id)
        .ok_or_else(|| CommandError::not_found(format!("Unknown provider: {id}")))
}

pub(super) async fn ensure_provider_enabled_locked(
    state: &AppState,
    provider_id: &str,
) -> Result<(), CommandError> {
    let mut enabled = current_enabled_providers(state);
    if enabled.iter().any(|id| id == provider_id) {
        return Ok(());
    }
    enabled.push(provider_id.to_string());
    set_enabled_providers(state, enabled).await
}

#[tauri::command]
pub async fn search_providers_list(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderStatus>, CommandError> {
    Ok(provider_statuses(&state).await)
}

#[tauri::command]
pub async fn search_set_active_provider(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    let _settings_guard = state.providers.settings_lock.lock().await;
    let provider = provider_by_id(&state, &provider_id).await?;
    let id = provider.id();
    if !current_enabled_providers(&state)
        .iter()
        .any(|enabled| enabled == id)
    {
        return Err(CommandError::validation(
            "Enable this provider before selecting it.",
        ));
    }
    set_active_provider(&state, id).await?;
    provider_status(&state, id).await
}

#[tauri::command]
pub async fn search_set_provider_enabled(
    provider_id: String,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<Vec<ProviderStatus>, CommandError> {
    let _settings_guard = state.providers.settings_lock.lock().await;
    let provider = provider_by_id(&state, &provider_id).await?;
    let id = provider.id();
    if enabled {
        ensure_provider_enabled_locked(&state, id).await?;
    } else {
        let mut others = current_enabled_providers(&state);
        others.retain(|other| other != id);
        set_enabled_providers(&state, others).await?;
    }

    let active = state.providers.active.read_safe().clone();
    let next_active = pick_effective_active_provider(&active, &current_enabled_providers(&state));
    if next_active != active {
        set_active_provider(&state, &next_active).await?;
    }
    Ok(provider_statuses(&state).await)
}
