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

/// Builds a fresh `ProviderRegistry` from persisted `app_settings` and `app_data_dir`. Sharing an
/// existing `InnerTubeClient` keeps YouTube's guest bootstrap (`VisitorData`, API key).
pub fn build_provider_registry(
    settings: &HashMap<String, String>,
    data_dir: &Path,
    shared_innertube: Option<Arc<providers::youtube::innertube::InnerTubeClient>>,
    playing: PlayingUri,
) -> Arc<ProviderRegistry> {
    let setting = |key: &str| settings.get(key).cloned().unwrap_or_default();
    let filled = |key: &str| Some(setting(key).trim().to_string()).filter(|text| !text.is_empty());
    let cookie = filled(YOUTUBE_COOKIE_KEY);
    let account_label = filled(YOUTUBE_ACCOUNT_LABEL_KEY);
    let cookies_path = youtube_cookies_file(data_dir);
    // The label goes with the sign-out. While it is there, the cookie is missing only because the
    // keyring could not be read.
    match &cookie {
        Some(raw_cookie) => youtube_cookies::activate(&cookies_path, raw_cookie),
        None => youtube_cookies::deactivate(&cookies_path, account_label.is_some()),
    }

    let (cache_enabled, cache_max_mb) = cache_meta::parse_cache_policy(settings);
    let browse_cache_dir = cache_meta::remote_audio_cache_dir(data_dir);
    let youtube = YouTubeConfig {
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
            .map_or_default(|raw| StreamQuality::from_setting(raw)),
        playing_ids: Some(Arc::new(move || playing.youtube_ids())),
    };
    let navidrome = NavidromeConfig {
        server_url: setting(NAVIDROME_URL_KEY),
        username: setting(NAVIDROME_USER_KEY),
        password: setting(NAVIDROME_PASS_KEY),
    };
    let jellyfin = JellyfinConfig {
        server_url: setting(JELLYFIN_URL_KEY),
        username: setting(JELLYFIN_USER_KEY),
        user_id: setting(JELLYFIN_USER_ID_KEY),
        access_token: setting(JELLYFIN_TOKEN_KEY),
        device_id: setting(JELLYFIN_DEVICE_ID_KEY),
    };
    Arc::new(ProviderRegistry::with_browse_cache(
        youtube,
        navidrome,
        jellyfin,
        Some(browse_cache_dir),
        cache_enabled,
    ))
}
