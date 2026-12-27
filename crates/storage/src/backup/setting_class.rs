//! Which app settings belong to a backup.

use super::BackupPart;

/// What kind of value an app setting holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettingClass {
    /// A choice of the listener.
    Settings,
    /// Part of the sound: equalizer, effects, DSP.
    Sound,
    /// Goes with the themes.
    Themes,
    /// Means something on this computer or in this session only.
    Machine,
    /// A sign-in: passwords, tokens and the accounts they belong to. Never leaves the computer.
    Secret,
}

impl SettingClass {
    /// The backup part that carries settings of this class.
    pub fn part(self) -> Option<BackupPart> {
        match self {
            Self::Settings => Some(BackupPart::Settings),
            Self::Sound => Some(BackupPart::Sound),
            Self::Themes => Some(BackupPart::Themes),
            Self::Machine | Self::Secret => None,
        }
    }
}

const SETTINGS: &[&str] = &[
    "album_playback_mode",
    "app_icon_style",
    "app_language",
    "auto_fetch_covers_bg",
    "autoplay_enabled",
    "close_to_tray",
    "crossfade_duration",
    "desktop_notifications_enabled",
    "discord_rpc_client_id",
    "discord_rpc_enabled",
    "library_check_on_startup",
    "library_watch_folders",
    "listening_history_enabled",
    "provider_cache_enabled",
    "provider_cache_max_mb",
    "restore_session_on_startup",
    "search_active_provider",
    "search_enabled_providers",
    "seek_fade_enabled",
    "sound_analysis_enabled",
    "tempo_analysis_enabled",
    "tools_auto_update",
    "update_check_enabled",
    "youtube_stream_quality",
    "ytdlp_auto_play_first",
    "ytdlp_auto_queue",
    "ytdlp_default_bitrate",
    "ytdlp_default_folder_structure",
    "ytdlp_default_format",
    "ytdlp_max_concurrency",
];

const SOUND: &[&str] = &[
    "bass_boost",
    "dsp_default_engine",
    "dsp_restore_on_startup",
    "dsp_saved_settings",
    "dynamics_state",
    "eq_enabled_on_startup",
    "limiter_enabled",
    "parametric_eq_state",
    "preamp_auto",
    "preamp_db",
    "sound_profile_shared",
    "stereo_widener_active",
    "stereo_widener_amount",
];

const THEMES: &[&str] = &["active_theme_id"];

const MACHINE: &[&str] = &[
    "audio_buffer_ms",
    "audio_output_device",
    "dsp_block_size",
    "jellyfin_device_id",
    "library.groupingRulesVersion",
    "library.mountPoints",
    "library.scanRoots",
    "main_window",
    "playback_session_state",
    "playback_volume",
    "sound_profile_device",
    "tools_last_update_check_ms",
    "update_last_checked",
    "update_last_result",
    "update_skipped_version",
    "ytdlp_default_dir",
];

const SECRET: &[&str] = &[
    "jellyfin_access_token",
    "jellyfin_server_url",
    "jellyfin_user_id",
    "jellyfin_username",
    "lastfm_custom_key",
    "lastfm_custom_secret",
    "lastfm_enabled",
    "lastfm_session_key",
    "lastfm_username",
    "listenbrainz_enabled",
    "listenbrainz_token",
    "navidrome_password",
    "navidrome_server_url",
    "navidrome_username",
    "youtube_account_label",
    "youtube_session_cookie",
];

/// The class of an app setting. `None` for a key nobody classified: it stays out of backups, so a
/// new token cannot leak by being forgotten here.
pub fn setting_class(key: &str) -> Option<SettingClass> {
    [
        (SETTINGS, SettingClass::Settings),
        (SOUND, SettingClass::Sound),
        (THEMES, SettingClass::Themes),
        (MACHINE, SettingClass::Machine),
        (SECRET, SettingClass::Secret),
    ]
    .into_iter()
    .find_map(|(keys, class)| keys.contains(&key).then_some(class))
}

/// Every setting of a class.
pub(crate) fn settings_of_part(part: BackupPart) -> &'static [&'static str] {
    match part {
        BackupPart::Settings => SETTINGS,
        BackupPart::Sound => SOUND,
        BackupPart::Themes => THEMES,
        BackupPart::Playlists | BackupPart::Favourites | BackupPart::Plays => &[],
    }
}
