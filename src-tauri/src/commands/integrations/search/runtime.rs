//! The provider registry of the running app: built in the background at startup, rebuilt when a
//! sign-in, a setting or an external tool changes.

use super::{
    PROVIDER_SECRET_KEYS, SEARCH_ACTIVE_PROVIDER_KEY, build_provider_registry, cache_meta,
    pick_effective_active_provider, resolve_enabled_providers, secrets, youtube_cookies,
    youtube_cookies_file, youtube_tool_limitation,
};
use crate::AppState;
use crate::commands::error::CommandError;
use crate::platform::secrets::default_secret_store;
use audio_engine::sync::RwLockExt;
use providers::{DEFAULT_PROVIDER_ID, MusicProvider, ProviderRegistry};
use std::collections::HashMap;

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tracing::warn;

/// How long the providers wait for the keyring before they start signed out. A locked keyring
/// answers only once the listener has typed its password.
const KEYRING_PATIENCE: Duration = Duration::from_secs(4);

/// Held while the sign-ins are read and the registry is built from them. A sign-out takes it too,
/// so that no reload brings back what it read before.
static RELOAD_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(super) async fn pause_reloads() -> tokio::sync::MutexGuard<'static, ()> {
    RELOAD_LOCK.lock().await
}

/// Reads the sign-ins, builds the providers and lets the waiting requests through; then looks at
/// the external tools. Run once, in the background: the keyring and the tools are slow.
pub(crate) async fn start_providers(state: AppState, settings: HashMap<String, String>) {
    // Before the first yt-dlp run that could use the sign-in.
    let cookies = youtube_cookies_file(&state.providers.data_dir);
    let _ = tokio::task::spawn_blocking(move || youtube_cookies::remove_leftover_copies(&cookies))
        .await;
    publish_signed_in(&state, settings).await;

    let limitation = || tokio::task::spawn_blocking(youtube_tool_limitation);
    let limitation_before = limitation().await.ok();
    crate::commands::tools::probe_tools(&state.providers.data_dir).await;
    if limitation().await.ok() != limitation_before
        && let Err(e) = reload_registry_from_db(&state).await
    {
        warn!("Failed to rebuild the providers after looking at the tools: {e}");
    }
}

/// Publishes the providers with their sign-ins, and without them first when the keyring is slow.
async fn publish_signed_in(state: &AppState, settings: HashMap<String, String>) {
    // A sign-in that arrives meanwhile has to be applied after this, not before.
    let _settings_guard = state.providers.settings_lock.lock().await;
    let mut signed_in = settings.clone();
    {
        let hydration = read_sign_ins(state, &mut signed_in);
        tokio::pin!(hydration);
        let in_time = tokio::time::timeout(KEYRING_PATIENCE, &mut hydration).await;
        if in_time.is_err() {
            warn!("The keyring is slow to answer; starting the providers signed out");
            publish_startup_registry(state, settings).await;
            hydration.await;
        }
    }
    publish_startup_registry(state, signed_in).await;
}

/// Puts the secrets of the sign-ins into `settings`.
async fn read_sign_ins(state: &AppState, settings: &mut HashMap<String, String>) {
    secrets::hydrate_and_migrate_provider_secrets(
        default_secret_store(),
        &state.db,
        &state.providers.data_dir,
        settings,
        &PROVIDER_SECRET_KEYS,
    )
    .await;
}

async fn publish_startup_registry(state: &AppState, settings: HashMap<String, String>) {
    let Ok(registry) = build_registry(state, &settings).await else {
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
    *providers.registry.write_safe() = registry;
    *providers.enabled.write_safe() = enabled;
    *providers.active.write_safe() = active;
    providers.mark_ready();
}

/// Builds the registry off the async threads: it looks for the tools on `PATH` and may write the
/// cookie file.
async fn build_registry(
    state: &AppState,
    settings: &HashMap<String, String>,
) -> Result<Arc<ProviderRegistry>, CommandError> {
    let settings = settings.clone();
    state
        .run_blocking(move |state| {
            let providers = &state.providers;
            build_provider_registry(
                &settings,
                &providers.data_dir,
                Some(Arc::clone(&providers.youtube_innertube)),
                providers.playing_uri.clone(),
            )
        })
        .await
}

pub(crate) async fn reload_registry_from_db(state: &AppState) -> Result<(), CommandError> {
    // The registry of the startup would otherwise replace this newer one.
    state.providers.wait_ready().await;
    let _reloading = pause_reloads().await;
    let mut settings = state.db.list_app_settings().await?;
    read_sign_ins(state, &mut settings).await;
    let (cache_enabled, cache_max_mb) = cache_meta::parse_cache_policy(&settings);
    let providers = &state.providers;
    providers
        .cache_enabled
        .store(cache_enabled, Ordering::Relaxed);
    providers
        .cache_max_mb
        .store(cache_max_mb, Ordering::Relaxed);
    let registry = build_registry(state, &settings).await?;
    let before = std::mem::replace(&mut *providers.registry.write_safe(), registry);
    cache_meta::forget_replaced_servers(providers, &before).await;
    Ok(())
}

pub(crate) async fn provider_by_id(
    state: &AppState,
    provider_id: &str,
) -> Result<Arc<dyn MusicProvider>, CommandError> {
    Ok(current_registry(state).await.get(provider_id)?)
}

/// The providers, once startup has read their sign-ins. Ask for it before
/// [`current_enabled_providers`], which does not wait.
pub(crate) async fn current_registry(state: &AppState) -> Arc<ProviderRegistry> {
    state.providers.ready_registry().await
}

pub(super) fn current_enabled_providers(state: &AppState) -> Vec<String> {
    state.providers.enabled.read_safe().clone()
}
