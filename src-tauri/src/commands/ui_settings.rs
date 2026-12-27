//! Settings contract: which app settings the UI may read and write.
//!
//! The settings table also holds what the backend alone manages: provider servers and sign-ins,
//! library folders, the saved session. A page that could change those could, for example, send a
//! stored token to another server. The UI therefore reaches only the keys listed here, and backend
//! code keeps using `Database` directly for the rest.
//!
//! The lists mirror `src/api/settings.ts`; `tests/it/ipc_contract_test.rs` compares them.

use super::error::CommandError;
use std::collections::HashMap;

/// Settings the UI may read and write (`SETTING_KEYS` in the frontend).
///
/// The `lastfm_*` and `listenbrainz_*` sign-ins are a deliberate exception to the rule above: the
/// scrobbling screen reads and writes them.
pub const UI_SETTING_KEYS: &[&str] = &[
    "album_playback_mode",
    "app_language",
    "auto_fetch_covers_bg",
    "autoplay_enabled",
    "bass_boost",
    "close_to_tray",
    "crossfade_duration",
    "desktop_notifications_enabled",
    "dsp_default_engine",
    "dsp_restore_on_startup",
    "dsp_saved_settings",
    "dynamics_state",
    "eq_enabled_on_startup",
    "lastfm_custom_key",
    "lastfm_custom_secret",
    "lastfm_enabled",
    "lastfm_session_key",
    "lastfm_username",
    "library_check_on_startup",
    "library_watch_folders",
    "limiter_enabled",
    "listenbrainz_enabled",
    "listenbrainz_token",
    "listening_history_enabled",
    "parametric_eq_state",
    "playback_volume",
    "preamp_auto",
    "preamp_db",
    "restore_session_on_startup",
    "seek_fade_enabled",
    "stereo_widener_active",
    "stereo_widener_amount",
    "tools_auto_update",
    "update_check_enabled",
    "update_skipped_version",
    "ytdlp_auto_play_first",
    "ytdlp_auto_queue",
    "ytdlp_default_bitrate",
    "ytdlp_default_dir",
    "ytdlp_default_folder_structure",
    "ytdlp_default_format",
    "ytdlp_max_concurrency",
];

/// Settings the UI may only read (`READ_ONLY_SETTING_KEYS` in the frontend): a command of their own
/// saves them and applies the change.
pub const UI_READ_ONLY_SETTING_KEYS: &[&str] = &["youtube_stream_quality"];

fn is_readable(key: &str) -> bool {
    UI_SETTING_KEYS.contains(&key) || UI_READ_ONLY_SETTING_KEYS.contains(&key)
}

/// Refuses a setting that the UI has no business reading.
pub fn ensure_ui_may_read(key: &str) -> Result<(), CommandError> {
    if is_readable(key) {
        return Ok(());
    }
    Err(CommandError::validation(format!(
        "The interface may not read the setting '{key}'"
    )))
}

/// Refuses a setting that the UI has no business changing.
pub fn ensure_ui_may_write(key: &str) -> Result<(), CommandError> {
    if UI_SETTING_KEYS.contains(&key) {
        return Ok(());
    }
    Err(CommandError::validation(format!(
        "The interface may not change the setting '{key}'"
    )))
}

/// Keeps only the settings the UI may read.
pub fn readable_by_ui(mut settings: HashMap<String, String>) -> HashMap<String, String> {
    settings.retain(|key, _| is_readable(key));
    settings
}
