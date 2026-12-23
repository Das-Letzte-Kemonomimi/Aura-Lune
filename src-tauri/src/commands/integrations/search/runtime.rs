//! The provider registry of the running app: built in the background at startup, rebuilt when a
//! sign-in, a setting or an external tool changes.

use super::{
    build_provider_registry_with_innertube, cache_meta, cached_youtube_tool_limitation,
    pick_effective_active_provider, provider_settings_lock, resolve_enabled_providers, secrets,
    PROVIDER_SECRET_KEYS, SEARCH_ACTIVE_PROVIDER_KEY,
};
use crate::commands::error::CommandError;
use crate::AppState;
use providers::{MusicProvider, ProviderRegistry, DEFAULT_PROVIDER_ID};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, PoisonError};
use std::time::Duration;

/// How long the providers wait for the keyring before they start signed out. A locked keyring
/// answers only once the listener has typed its password.
const KEYRING_PATIENCE: Duration = Duration::from_secs(4);

/// Reads the sign-ins, builds the providers and lets the waiting requests through; then looks at
/// the external tools. Run once, in the background: the keyring and the tools are slow.
pub(crate) async fn start_providers(state: AppState, settings: HashMap<String, String>) {
    {
        // A sign-in that arrives meanwhile has to be applied after this, not before.
        let _settings_guard = provider_settings_lock().lock().await;
        let mut signed_in = settings.clone();
        {
            let hydration = secrets::hydrate_and_migrate_provider_secrets(
                &state.db,
                &state.providers.data_dir,
                &mut signed_in,
                &PROVIDER_SECRET_KEYS,
            );
            tokio::pin!(hydration);
            let in_time = tokio::time::timeout(KEYRING_PATIENCE, &mut hydration).await;
            if in_time.is_err() {
                tracing::warn!("The keyring is slow to answer; starting the providers signed out");
                publish_startup_registry(&state, settings).await;
                hydration.await;
            }
        }
        publish_startup_registry(&state, signed_in).await;
    }

    let limitation_before = cached_youtube_tool_limitation();
    crate::commands::tools::probe_tools(&state.providers.data_dir).await;
    if cached_youtube_tool_limitation() == limitation_before {
        return;
    }
    if let Err(e) = reload_registry_from_db(&state, &state.providers.data_dir).await {
        tracing::warn!("Failed to rebuild the providers after looking at the tools: {e}");
    }
}

async fn publish_startup_registry(state: &AppState, settings: HashMap<String, String>) {
    let registry = build_registry(state, &settings, &state.providers.data_dir).await;
    let Ok(registry) = registry else {
        return;
    };
    let enabled = resolve_enabled_providers(&settings, &registry);
    let saved_active = settings
        .get(SEARCH_ACTIVE_PROVIDER_KEY)
        .map(|id| id.trim())
        .filter(|id| !id.is_empty())
        .unwrap_or(DEFAULT_PROVIDER_ID);
    let active = pick_effective_active_provider(saved_active, &enabled);

    let providers = &state.providers;
    store(&providers.registry, registry);
    store(&providers.enabled, enabled);
    store(&providers.active, active);
    providers.mark_ready();
}

fn store<T>(slot: &std::sync::RwLock<T>, value: T) {
    *slot.write().unwrap_or_else(PoisonError::into_inner) = value;
}

/// Builds the registry off the async threads: it looks for the tools on `PATH` and may write the
/// cookie file.
async fn build_registry(
    state: &AppState,
    settings: &HashMap<String, String>,
    data_dir: &Path,
) -> Result<Arc<ProviderRegistry>, CommandError> {
    let settings = settings.clone();
    let data_dir = data_dir.to_path_buf();
    let innertube = Arc::clone(&state.providers.youtube_innertube);
    Ok(tokio::task::spawn_blocking(move || {
        build_provider_registry_with_innertube(&settings, &data_dir, Some(innertube))
    })
    .await?)
}

pub(crate) async fn reload_registry_from_db(
    state: &AppState,
    data_dir: &Path,
) -> Result<(), CommandError> {
    // The registry of the startup would otherwise replace this newer one.
    state.providers.wait_ready().await;
    let mut settings = state.db.list_app_settings().await?;
    secrets::hydrate_and_migrate_provider_secrets(
        &state.db,
        data_dir,
        &mut settings,
        &PROVIDER_SECRET_KEYS,
    )
    .await;
    let (cache_enabled, cache_max_mb) = cache_meta::parse_cache_policy(&settings);
    let providers = &state.providers;
    providers
        .cache_enabled
        .store(cache_enabled, Ordering::Relaxed);
    providers
        .cache_max_mb
        .store(cache_max_mb, Ordering::Relaxed);
    store(
        &providers.registry,
        build_registry(state, &settings, data_dir).await?,
    );
    Ok(())
}

pub(crate) async fn provider_by_id(
    state: &AppState,
    provider_id: &str,
) -> Option<Arc<dyn MusicProvider>> {
    current_registry(state).await.get(provider_id).ok()
}

/// The providers, once startup has read their sign-ins. Ask for it before
/// [`current_enabled_providers`] and [`current_active_provider_id`], which do not wait.
pub(super) async fn current_registry(state: &AppState) -> Arc<ProviderRegistry> {
    state.providers.wait_ready().await;
    let registry = state.providers.registry.read();
    Arc::clone(&registry.unwrap_or_else(PoisonError::into_inner))
}

pub(super) fn current_active_provider_id(state: &AppState) -> String {
    let active = state.providers.active.read();
    active.unwrap_or_else(PoisonError::into_inner).clone()
}

pub(super) fn current_enabled_providers(state: &AppState) -> Vec<String> {
    let enabled = state.providers.enabled.read();
    enabled.unwrap_or_else(PoisonError::into_inner).clone()
}
