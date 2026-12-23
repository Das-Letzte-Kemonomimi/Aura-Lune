//! Which providers are on, and which one is active.

use super::*;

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

pub(super) async fn ensure_provider_enabled_locked(
    state: &AppState,
    provider_id: &str,
) -> Result<(), CommandError> {
    let mut updated = current_enabled_providers(state);
    if updated.iter().any(|id| id == provider_id) {
        return Ok(());
    }
    updated.push(provider_id.to_string());
    persist_enabled_providers(state, &updated).await?;
    *state.providers.enabled.write_safe() = updated;
    Ok(())
}

#[tauri::command]
pub async fn search_providers_list(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderStatus>, CommandError> {
    let registry = current_registry(&state).await;
    let active = current_active_provider_id(&state);
    let enabled = current_enabled_providers(&state);
    Ok(registry.list_statuses_with_enabled(&active, &enabled))
}

#[tauri::command]
pub async fn search_set_active_provider(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    let _settings_guard = state.providers.settings_lock.lock().await;
    let registry = current_registry(&state).await;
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
    *state.providers.active.write_safe() = id.clone();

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
    let _settings_guard = state.providers.settings_lock.lock().await;
    let registry = current_registry(&state).await;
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
    *state.providers.enabled.write_safe() = next_enabled.clone();

    let current_active = current_active_provider_id(&state);
    let next_active = pick_effective_active_provider(&current_active, &next_enabled);
    if next_active != current_active {
        state
            .db
            .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, &next_active)
            .await?;
        *state.providers.active.write_safe() = next_active.clone();
    }

    Ok(registry.list_statuses_with_enabled(&next_active, &next_enabled))
}
