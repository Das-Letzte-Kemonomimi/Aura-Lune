//! Authentication, credential persistence, and sign-out commands for search providers.

use super::enabled::{ensure_provider_enabled_locked, provider_status, set_active_provider};
use super::runtime::pause_reloads;
use super::{
    JELLYFIN_DEVICE_ID_KEY, JELLYFIN_TOKEN_KEY, JELLYFIN_URL_KEY, JELLYFIN_USER_ID_KEY,
    JELLYFIN_USER_KEY, NAVIDROME_PASS_KEY, NAVIDROME_URL_KEY, NAVIDROME_USER_KEY,
    YOUTUBE_ACCOUNT_LABEL_KEY, YOUTUBE_COOKIE_KEY, reload_registry_from_db, youtube_cookies_file,
};
use super::{secrets, youtube_cookies};
use crate::AppState;
use crate::commands::error::CommandError;
use crate::platform::secrets::{SecretStore, default_secret_store};

use providers::{
    NavidromeConfig, NavidromeProvider, ProviderStatus, YouTubeConfig, YouTubeMusicProvider,
};
use std::hash::BuildHasher;
use std::path::Path;
use tauri::State;
use tracing::info;

async fn activate_configured_provider(
    state: &AppState,
    provider_id: &str,
) -> Result<ProviderStatus, CommandError> {
    let _settings_guard = state.providers.settings_lock.lock().await;
    set_active_provider(state, provider_id).await?;
    ensure_provider_enabled_locked(state, provider_id).await?;
    reload_registry_from_db(state).await?;
    provider_status(state, provider_id).await
}

async fn save_settings(
    db: &storage::Database,
    settings: &[(&str, &str)],
) -> Result<(), CommandError> {
    for (key, value) in settings {
        db.set_app_setting(key, value).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn search_configure_navidrome(
    server_url: String,
    username: String,
    password: String,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_configure_navidrome");
    let config = NavidromeConfig {
        server_url: providers::validate_self_hosted_url(&server_url)?,
        username: username.trim().to_string(),
        password,
    };
    NavidromeProvider::new(config.clone())
        .verify_connection()
        .await?;

    let data_dir = &state.providers.data_dir;
    secrets::store_provider_secret(data_dir, NAVIDROME_PASS_KEY, &config.password).await?;
    save_settings(
        &state.db,
        &[
            (NAVIDROME_URL_KEY, &config.server_url),
            (NAVIDROME_USER_KEY, &config.username),
            (NAVIDROME_PASS_KEY, ""),
        ],
    )
    .await?;
    activate_configured_provider(&state, "navidrome").await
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
        providers::jellyfin::authenticate(server_url, username, password, &device_id).await?;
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
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_configure_jellyfin");
    let server_url = providers::validate_self_hosted_url(&server_url)?;
    let username = username.trim();
    let (user_id, access_token) =
        authenticate_jellyfin(&state.db, &server_url, username, &password).await?;

    let data_dir = &state.providers.data_dir;
    secrets::store_provider_secret(data_dir, JELLYFIN_TOKEN_KEY, &access_token).await?;
    save_settings(
        &state.db,
        &[
            (JELLYFIN_URL_KEY, &server_url),
            (JELLYFIN_USER_KEY, username),
            (JELLYFIN_USER_ID_KEY, &user_id),
            (JELLYFIN_TOKEN_KEY, ""),
        ],
    )
    .await?;
    activate_configured_provider(&state, "jellyfin").await
}

pub(crate) async fn persist_verified_youtube_session(
    state: &AppState,
    raw_cookie: &str,
) -> Result<ProviderStatus, CommandError> {
    let cookie = raw_cookie.trim().to_string();
    let probe = YouTubeMusicProvider::new(YouTubeConfig::default());
    let account_label = probe.verify_cookie(&cookie).await?;

    let data_dir = &state.providers.data_dir;
    secrets::store_provider_secret(data_dir, YOUTUBE_COOKIE_KEY, &cookie).await?;
    let cookie_path = youtube_cookies_file(data_dir);
    tokio::task::spawn_blocking(move || youtube_cookies::store(&cookie_path, &cookie)).await??;
    save_settings(
        &state.db,
        &[
            (YOUTUBE_COOKIE_KEY, ""),
            (YOUTUBE_ACCOUNT_LABEL_KEY, &account_label),
        ],
    )
    .await?;
    activate_configured_provider(state, "youtube").await
}

#[tauri::command]
pub async fn search_sign_in_youtube(
    cookie: String,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_sign_in_youtube");
    persist_verified_youtube_session(&state, &cookie).await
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
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_provider_sign_out('{provider_id}')");
    let provider_id = provider_id.trim();
    let data_dir = &state.providers.data_dir;
    let _settings_guard = state.providers.settings_lock.lock().await;
    {
        let _no_reload = pause_reloads().await;
        forget_provider_sign_in(default_secret_store(), &state.db, data_dir, provider_id).await?;
    }

    let browse_file = providers::browse_cache::browse_cache_file(
        &super::cache_meta::remote_audio_cache_dir(data_dir),
        provider_id,
    );
    let _ = tokio::fs::remove_file(&browse_file).await;
    reload_registry_from_db(&state).await?;
    // The account's old provider may have written its last change in between.
    let _ = tokio::fs::remove_file(&browse_file).await;
    provider_status(&state, provider_id).await
}
