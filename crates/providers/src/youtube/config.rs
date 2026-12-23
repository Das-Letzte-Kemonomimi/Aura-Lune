//! Settings of the YouTube provider.

use super::*;

#[derive(Clone)]
pub struct YouTubeConfig {
    pub session_cookie: Option<String>,
    pub account_label: Option<String>,
    pub cookies_file_path: Option<PathBuf>,
    pub stream_cache_dir: Option<PathBuf>,
    pub browse_cache_dir: Option<PathBuf>,
    pub shared_innertube: Option<Arc<InnerTubeClient>>,
    pub ytdlp_runner: Option<Arc<dyn YtDlpRunner>>,
    pub tool_limitation: Option<ProviderLimitation>,
    pub cache_enabled: bool,
    pub cache_max_bytes: u64,
    /// Bitrate ceiling for new downloads; cached files below it are downloaded again.
    pub stream_quality: StreamQuality,
    /// Video ids of the tracks playing right now. Their cached files survive a prune, even with
    /// the cache off (budget 0), which otherwise deletes every file but the one just resolved.
    pub playing_ids: Option<PlayingIds>,
}

/// Returns the YouTube video ids that are playing now (see [`YouTubeConfig::playing_ids`]).
pub type PlayingIds = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

impl Default for YouTubeConfig {
    fn default() -> Self {
        Self {
            session_cookie: None,
            account_label: None,
            cookies_file_path: None,
            stream_cache_dir: None,
            browse_cache_dir: None,
            shared_innertube: None,
            ytdlp_runner: None,
            tool_limitation: None,
            cache_enabled: true,
            cache_max_bytes: DEFAULT_MAX_CACHED_AUDIO_BYTES,
            playing_ids: None,
            stream_quality: StreamQuality::default(),
        }
    }
}
