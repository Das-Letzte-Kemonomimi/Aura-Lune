//! Authentication, credential persistence, and sign-out commands for search providers.

use super::secrets;
use super::{
    current_active_provider_id, current_enabled_providers, current_registry,
    ensure_provider_enabled, reload_registry_from_db, youtube_cookies_file, JELLYFIN_TOKEN_KEY,
    JELLYFIN_URL_KEY, JELLYFIN_USER_ID_KEY, JELLYFIN_USER_KEY, NAVIDROME_PASS_KEY,
    NAVIDROME_URL_KEY, NAVIDROME_USER_KEY, SEARCH_ACTIVE_PROVIDER_KEY, YOUTUBE_ACCOUNT_LABEL_KEY,
    YOUTUBE_COOKIE_KEY,
};
use crate::commands::error::CommandError;
use crate::AppState;
use providers::youtube::innertube::to_netscape_cookies_txt;
use providers::{
    JellyfinProvider, NavidromeConfig, NavidromeProvider, ProviderStatus, YouTubeConfig,
    YouTubeMusicProvider,
};
use std::path::Path;
use tauri::{Manager, State};
use tracing::info;

pub(super) fn write_private_cookie_file(path: &Path, raw_cookie: &str) -> Result<(), CommandError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| CommandError::from(e).context("Failed to create provider data dir"))?;
    }
    let content = to_netscape_cookies_txt(raw_cookie);
    std::fs::write(path, content)
        .map_err(|e| CommandError::from(e).context("Failed to store provider cookie file"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

async fn activate_configured_provider(
    state: &AppState,
    data_dir: &Path,
    provider_id: &str,
) -> Result<ProviderStatus, CommandError> {
    state
        .db
        .set_app_setting(SEARCH_ACTIVE_PROVIDER_KEY, provider_id)
        .await?;
    if let Ok(mut guard) = state.active_search_provider.write() {
        *guard = provider_id.to_string();
    }
    ensure_provider_enabled(state, provider_id).await?;
    reload_registry_from_db(state, data_dir).await?;

    let enabled = current_enabled_providers(state);
    let registry = current_registry(state);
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
        JellyfinProvider::authenticate(&normalized_url, &trimmed_user, &password).await?;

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
    tokio::task::spawn_blocking(move || write_private_cookie_file(&cookie_path, &cookie_for_file))
        .await
        .map_err(|e| CommandError::internal(format!("Cookie file task failed: {e}")))??;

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

#[tauri::command]
pub async fn search_provider_sign_out(
    provider_id: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_provider_sign_out('{}')", provider_id);
    let data_dir = app.path().app_data_dir()?;
    match provider_id.trim() {
        "youtube" => {
            secrets::delete_provider_secret(&data_dir, YOUTUBE_COOKIE_KEY).await?;
            state.db.set_app_setting(YOUTUBE_COOKIE_KEY, "").await?;
            state
                .db
                .set_app_setting(YOUTUBE_ACCOUNT_LABEL_KEY, "")
                .await?;
            let cookie_path = youtube_cookies_file(&data_dir);
            let _ = tokio::fs::remove_file(cookie_path).await;
        }
        "navidrome" => {
            secrets::delete_provider_secret(&data_dir, NAVIDROME_PASS_KEY).await?;
            state.db.set_app_setting(NAVIDROME_URL_KEY, "").await?;
            state.db.set_app_setting(NAVIDROME_USER_KEY, "").await?;
            state.db.set_app_setting(NAVIDROME_PASS_KEY, "").await?;
        }
        "jellyfin" => {
            secrets::delete_provider_secret(&data_dir, JELLYFIN_TOKEN_KEY).await?;
            state.db.set_app_setting(JELLYFIN_URL_KEY, "").await?;
            state.db.set_app_setting(JELLYFIN_USER_KEY, "").await?;
            state.db.set_app_setting(JELLYFIN_USER_ID_KEY, "").await?;
            state.db.set_app_setting(JELLYFIN_TOKEN_KEY, "").await?;
        }
        other => {
            return Err(CommandError::not_found(format!(
                "Unknown provider: {other}"
            )));
        }
    }

    let browse_file = providers::browse_cache::browse_cache_file(
        &super::cache_meta::remote_audio_cache_dir(&data_dir),
        provider_id.trim(),
    );
    let _ = tokio::fs::remove_file(browse_file).await;

    reload_registry_from_db(&state, &data_dir).await?;
    let active = current_active_provider_id(&state);
    let enabled = current_enabled_providers(&state);
    let registry = current_registry(&state);
    registry
        .list_statuses_with_enabled(&active, &enabled)
        .into_iter()
        .find(|s| s.id == provider_id.trim())
        .ok_or_else(|| CommandError::not_found(format!("Unknown provider: {provider_id}")))
}
