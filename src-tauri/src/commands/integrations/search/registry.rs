//! Builds the list of music providers from the settings.

use super::*;

struct HostYtDlpRunner;

#[async_trait]
impl YtDlpRunner for HostYtDlpRunner {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError> {
        let mut cmd = crate::platform::env::ytdlp_tokio_command();
        if resolution::is_background_resolve() {
            crate::platform::env::lower_child_priority(&mut cmd);
        }
        youtube_cookies::run_with_cookie_copy(cmd, request).await
    }
}

pub fn youtube_cookies_file(data_dir: &Path) -> PathBuf {
    data_dir
        .join("providers")
        .join("youtube")
        .join("cookies.txt")
}

/// What YouTube cannot do with the external tools found now (`yt-dlp`, a JS runtime). Looks at
/// files, so not for the async threads.
pub(super) fn youtube_tool_limitation() -> Option<ProviderLimitation> {
    let launch = crate::platform::env::current_ytdlp_launch();
    let has_ytdlp = launch
        .executable
        .as_deref()
        .is_some_and(crate::platform::env::is_executable_file);
    detect_ytdlp_tool_limitation(has_ytdlp, launch.js_runtime.is_some())
}

/// Builds a fresh `ProviderRegistry` from persisted `app_settings` and `app_data_dir`.
pub fn build_provider_registry(
    settings: &HashMap<String, String>,
    data_dir: &Path,
) -> Arc<ProviderRegistry> {
    build_provider_registry_with_innertube(settings, data_dir, None, PlayingUri::default())
}

/// Builds a fresh `ProviderRegistry` while optionally sharing an existing `InnerTubeClient`
/// so YouTube guest bootstrap (`VisitorData`, API key) survives registry reloads.
pub fn build_provider_registry_with_innertube(
    settings: &HashMap<String, String>,
    data_dir: &Path,
    shared_innertube: Option<Arc<providers::youtube::innertube::InnerTubeClient>>,
    playing: PlayingUri,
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
    // The label goes with the sign-out. While it is there, the cookie is missing only because the
    // keyring could not be read.
    match cookie {
        Some(ref raw_cookie) => youtube_cookies::activate(&cookies_path, raw_cookie),
        None => youtube_cookies::deactivate(&cookies_path, account_label.is_some()),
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
        tool_limitation: youtube_tool_limitation(),
        cache_enabled,
        cache_max_bytes: cache_meta::max_bytes_for_mb(cache_max_mb),
        stream_quality: settings
            .get(YOUTUBE_STREAM_QUALITY_KEY)
            .map(|raw| StreamQuality::from_setting(raw))
            .unwrap_or_default(),
        playing_ids: Some(Arc::new(move || playing.youtube_ids())),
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
        device_id: settings
            .get(JELLYFIN_DEVICE_ID_KEY)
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
