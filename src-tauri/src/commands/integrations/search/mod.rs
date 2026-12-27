//! Tauri IPC commands for extensible streaming & self-hosted search providers (YouTube Music, Navidrome, Jellyfin).

pub mod auth;
pub mod auth_browser;
mod browse;
pub mod cache_meta;
mod enabled;
pub mod loudness;
mod play;
mod registry;
pub mod resolution;
mod runtime;
pub mod secrets;
pub mod server_sync;
pub mod youtube_cookies;

use super::super::error::CommandError;
use super::super::playback::clear_radio_state;
use super::super::queue::{new_queue_item_id, persist_queue_state};
use crate::AppState;
use crate::commands::queue::{after_track_switch, single_to_play, with_downloads};
use async_trait::async_trait;
use audio_engine::sync::RwLockExt;
pub(crate) use auth::persist_verified_youtube_session;
pub use auth::{
    search_configure_jellyfin, search_configure_navidrome, search_provider_sign_out,
    search_sign_in_youtube,
};
pub use auth_browser::{search_import_youtube_browser_cookies, search_open_youtube_auth_browser};
pub use cache_meta::{
    search_get_cache_stats, search_get_queue_provider_meta, search_update_cache_settings,
};
use domain::queue::{QueueItem, QueueMutationAck};
use providers::youtube::{StreamQuality, YtDlpRequest, YtDlpRunner, detect_ytdlp_tool_limitation};
use providers::{
    BrowseCategory, BrowsePage, CatalogItem, CatalogItemKind, CollectionDetail,
    DEFAULT_PROVIDER_ID, JellyfinConfig, NavidromeConfig, ProviderError, ProviderLimitation,
    ProviderRegistry, ProviderStatus, ResolvedStream, SearchResults, YouTubeConfig,
    build_logical_uri,
};
pub use resolution::{
    PlayingUri, invalidate_provider_stream, prewarm_provider_uri, resolve_provider_uri_blocking,
};
pub(crate) use runtime::current_registry;
use runtime::{current_active_provider_id, current_enabled_providers};
pub(crate) use runtime::{provider_by_id, reload_registry_from_db, start_providers};
use serde::{Deserialize, Serialize};
pub use server_sync::*;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{Manager, State};

use browse::record_provider_covers;
pub use browse::*;
use enabled::ensure_provider_enabled_locked;
pub use enabled::*;
pub use play::*;
use registry::youtube_tool_limitation;
pub use registry::*;

pub const SEARCH_ACTIVE_PROVIDER_KEY: &str = "search_active_provider";

pub const SEARCH_ENABLED_PROVIDERS_KEY: &str = "search_enabled_providers";

pub const YOUTUBE_COOKIE_KEY: &str = "youtube_session_cookie";

pub const YOUTUBE_ACCOUNT_LABEL_KEY: &str = "youtube_account_label";

/// `best` (default) | `balanced` | `data_saver` (see [`StreamQuality`]).
pub const YOUTUBE_STREAM_QUALITY_KEY: &str = "youtube_stream_quality";

pub const NAVIDROME_URL_KEY: &str = "navidrome_server_url";

pub const NAVIDROME_USER_KEY: &str = "navidrome_username";

pub const NAVIDROME_PASS_KEY: &str = "navidrome_password";

pub const JELLYFIN_URL_KEY: &str = "jellyfin_server_url";

pub const JELLYFIN_USER_KEY: &str = "jellyfin_username";

pub const JELLYFIN_USER_ID_KEY: &str = "jellyfin_user_id";

pub const JELLYFIN_TOKEN_KEY: &str = "jellyfin_access_token";

/// The id this installation signs in to Jellyfin with. Never leaves the computer: two computers
/// with one id sign each other out. Missing until the first sign-in that made one.
pub const JELLYFIN_DEVICE_ID_KEY: &str = "jellyfin_device_id";

pub const PROVIDER_SECRET_KEYS: [&str; 3] =
    [YOUTUBE_COOKIE_KEY, NAVIDROME_PASS_KEY, JELLYFIN_TOKEN_KEY];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueInsertMode {
    PlayNext,
    Append,
}

/// What starting playback from Search does to the queue (the "Playback Queue Behavior" setting).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchPlayMode {
    /// The items become the queue.
    #[default]
    Replace,
    /// The items are added to the end of the queue.
    Append,
    /// Only the chosen item plays; the queue is left alone.
    Single,
}
