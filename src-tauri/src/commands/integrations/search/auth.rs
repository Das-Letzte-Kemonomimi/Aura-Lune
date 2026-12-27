//! Authentication, credential persistence, and sign-out commands for search providers.

use super::runtime::pause_reloads;
use super::{
    JELLYFIN_DEVICE_ID_KEY, JELLYFIN_TOKEN_KEY, JELLYFIN_URL_KEY, JELLYFIN_USER_ID_KEY,
    JELLYFIN_USER_KEY, NAVIDROME_PASS_KEY, NAVIDROME_URL_KEY, NAVIDROME_USER_KEY,
    SEARCH_ACTIVE_PROVIDER_KEY, YOUTUBE_ACCOUNT_LABEL_KEY, YOUTUBE_COOKIE_KEY,
    current_active_provider_id, current_enabled_providers, current_registry,
    ensure_provider_enabled_locked, reload_registry_from_db, youtube_cookies_file,
};
use super::{secrets, youtube_cookies};
use crate::AppState;
use crate::commands::error::CommandError;
use crate::platform::secrets::{SecretStore, default_secret_store};
use audio_engine::sync::RwLockExt;
use providers::{
    JellyfinProvider, NavidromeConfig, NavidromeProvider, ProviderStatus, YouTubeConfig,
    YouTubeMusicProvider,
};
use std::hash::BuildHasher;
use std::path::Path;
use tauri::{Manager, State};
use tracing::info;

async fn activate_configured_provider(
    state: &AppState,
    data_dir: &Path,
    provider_id: &str,
) -> Result<ProviderStatus, CommandError> {
    let _settings_guard = state.providers.settings_lock.lock().await;
    state
        .db
        .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, provider_id)
        .await?;
    *state.providers.active.write_safe() = provider_id.to_string();
    ensure_provider_enabled_locked(state, provider_id).await?;
    reload_registry_from_db(state, data_dir).await?;

    let registry = current_registry(state).await;
    let enabled = current_enabled_providers(state);
    registry
        .list_statuses_with_enabled(provider_id, &enabled)
        .into_iter()
        .find(|s| s.id == provider_id)
        .ok_or_else(|| {
            CommandError::internal(format!("Provider '{provider_id}' missing from registry"))
        })
}

#[tauri::command]
pub async fn search_configure_navidrome(
    server_url: String,
    username: String,
    password: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_configure_navidrome");
    let normalized_url = providers::validate_self_hosted_url(&server_url)?;
    let trimmed_user = username.trim().to_string();
    let cfg = NavidromeConfig {
        server_url: normalized_url.clone(),
        username: trimmed_user.clone(),
        password: password.clone(),
    };
    let probe = NavidromeProvider::new(cfg);
    probe.verify_connection().await?;

    let data_dir = app.path().app_data_dir()?;
    secrets::store_provider_secret(&data_dir, NAVIDROME_PASS_KEY, &password).await?;

    state
        .db
        .set_app_setting(NAVIDROME_URL_KEY, &normalized_url)
        .await?;
    state
        .db
        .set_app_setting(NAVIDROME_USER_KEY, &trimmed_user)
        .await?;
    state.db.set_app_setting(NAVIDROME_PASS_KEY, "").await?;

    activate_configured_provider(&state, &data_dir, "navidrome").await
}

/// Signs in to a Jellyfin server as this installation, returning `(user_id, access_token)`. The
/// device id is made for the first sign-in and kept from then on.
pub async fn authenticate_jellyfin(
    db: &storage::Database,
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<(String, String), CommandError> {
    let saved = db
        .get_app_setting(JELLYFIN_DEVICE_ID_KEY)
        .await?
        .filter(|id| !id.trim().is_empty());
    let device_id = saved.clone().unwrap_or_else(new_device_id);
    let signed_in =
        JellyfinProvider::authenticate(server_url, username, password, &device_id).await?;
    if saved.is_none() {
        db.set_app_setting(JELLYFIN_DEVICE_ID_KEY, &device_id)
            .await?;
    }
    Ok(signed_in)
}

fn new_device_id() -> String {
    let part = || std::hash::RandomState::new().hash_one(std::process::id());
    format!("auralune-{:016x}{:016x}", part(), part())
}

#[tauri::command]
pub async fn search_configure_jellyfin(
    server_url: String,
    username: String,
    password: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_configure_jellyfin");
    let normalized_url = providers::validate_self_hosted_url(&server_url)?;
    let trimmed_user = username.trim().to_string();
    let (user_id, access_token) =
        authenticate_jellyfin(&state.db, &normalized_url, &trimmed_user, &password).await?;

    let data_dir = app.path().app_data_dir()?;
    secrets::store_provider_secret(&data_dir, JELLYFIN_TOKEN_KEY, &access_token).await?;

    state
        .db
        .set_app_setting(JELLYFIN_URL_KEY, &normalized_url)
        .await?;
    state
        .db
        .set_app_setting(JELLYFIN_USER_KEY, &trimmed_user)
        .await?;
    state
        .db
        .set_app_setting(JELLYFIN_USER_ID_KEY, &user_id)
        .await?;
    state.db.set_app_setting(JELLYFIN_TOKEN_KEY, "").await?;

    activate_configured_provider(&state, &data_dir, "jellyfin").await
}

pub(crate) async fn persist_verified_youtube_session(
    app: &tauri::AppHandle,
    state: &AppState,
    raw_cookie: &str,
) -> Result<ProviderStatus, CommandError> {
    let trimmed_cookie = raw_cookie.trim().to_string();
    let probe = YouTubeMusicProvider::new(YouTubeConfig::default());
    let account_label = probe.verify_cookie(&trimmed_cookie).await?;

    let data_dir = app.path().app_data_dir()?;
    let cookie_path = youtube_cookies_file(&data_dir);
    let cookie_for_file = trimmed_cookie.clone();
    tokio::task::spawn_blocking(move || youtube_cookies::store(&cookie_path, &cookie_for_file))
        .await??;

    secrets::store_provider_secret(&data_dir, YOUTUBE_COOKIE_KEY, &trimmed_cookie).await?;

    state.db.set_app_setting(YOUTUBE_COOKIE_KEY, "").await?;
    state
        .db
        .set_app_setting(YOUTUBE_ACCOUNT_LABEL_KEY, &account_label)
        .await?;

    activate_configured_provider(state, &data_dir, "youtube").await
}

#[tauri::command]
pub async fn search_sign_in_youtube(
    cookie: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_sign_in_youtube");
    persist_verified_youtube_session(&app, &state, &cookie).await
}

/// Removes the sign-in of a provider from the keyring, the settings and the files. The keyring comes
/// first: when it refuses, the provider stays signed in and the listener can try again.
pub async fn forget_provider_sign_in(
    store: &'static dyn SecretStore,
    db: &storage::Database,
    data_dir: &Path,
    provider_id: &str,
) -> Result<(), CommandError> {
    let (secret_key, settings): (&'static str, &[&str]) = match provider_id {
        "youtube" => (
            YOUTUBE_COOKIE_KEY,
            &[YOUTUBE_COOKIE_KEY, YOUTUBE_ACCOUNT_LABEL_KEY],
        ),
        "navidrome" => (
            NAVIDROME_PASS_KEY,
            &[NAVIDROME_URL_KEY, NAVIDROME_USER_KEY, NAVIDROME_PASS_KEY],
        ),
        "jellyfin" => (
            JELLYFIN_TOKEN_KEY,
            &[
                JELLYFIN_URL_KEY,
                JELLYFIN_USER_KEY,
                JELLYFIN_USER_ID_KEY,
                JELLYFIN_TOKEN_KEY,
            ],
        ),
        other => {
            return Err(CommandError::not_found(format!(
                "Unknown provider: {other}"
            )));
        }
    };
    let dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        secrets::delete_provider_secret_with_store(store, &dir, secret_key)
    })
    .await??;
    for key in settings {
        db.set_app_setting(key, "").await?;
    }
    if provider_id == "youtube" {
        let cookies = youtube_cookies_file(data_dir);
        tokio::task::spawn_blocking(move || youtube_cookies::deactivate(&cookies, false)).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn search_provider_sign_out(
    provider_id: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_provider_sign_out('{}')", provider_id);
    let _settings_guard = state.providers.settings_lock.lock().await;
    let data_dir = app.path().app_data_dir()?;
    {
        let _no_reload = pause_reloads().await;
        forget_provider_sign_in(
            default_secret_store(),
            &state.db,
            &data_dir,
            provider_id.trim(),
        )
        .await?;
    }

    let browse_file = providers::browse_cache::browse_cache_file(
        &super::cache_meta::remote_audio_cache_dir(&data_dir),
        provider_id.trim(),
    );
    let _ = tokio::fs::remove_file(&browse_file).await;

    reload_registry_from_db(&state, &data_dir).await?;
    // The account's old provider may have written its last change in between.
    let _ = tokio::fs::remove_file(&browse_file).await;
    let registry = current_registry(&state).await;
    let active = current_active_provider_id(&state);
    let enabled = current_enabled_providers(&state);
    registry
        .list_statuses_with_enabled(&active, &enabled)
        .into_iter()
        .find(|s| s.id == provider_id.trim())
        .ok_or_else(|| CommandError::not_found(format!("Unknown provider: {provider_id}")))
}
