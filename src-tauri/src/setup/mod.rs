//! App initialisation and lifecycle (Linux environment, app state, tray, lifecycle).

pub mod app_init;
pub mod autoplay;
pub mod background_covers;
mod database_swap;
pub mod fatal;
mod idle_worker;
pub mod library_watcher;
pub mod linux_env;
pub mod pending_maintenance;
pub mod playback_ticker;
pub mod restore;
pub mod server_plays;
pub mod session;
pub mod shutdown;
pub mod silence_trim;
pub mod sound_analysis;
pub mod sound_profiles;
mod startup_tasks;
pub mod tempo_analysis;
pub mod text_encoder;
pub mod tray;
pub mod update_checker;
pub mod window_activity;
pub mod window_layout;

pub use app_init::init_app;
pub use background_covers::spawn_background_cover_worker;
pub use library_watcher::spawn_library_watcher;
#[cfg(target_os = "linux")]
pub use linux_env::strip_appimage_env;
pub use linux_env::{
    JsRuntimeKind, YtDlpLaunch, app_data_dir, configure_linux_webview, current_ytdlp_launch,
    find_executable_path_in_path, host_command, host_path_without_appdir, host_tokio_command,
    init_linux_environment, is_executable_file, is_ytdlp_available, lower_child_priority,
    managed_deno_path_in, managed_tools_dir_in, managed_ytdlp_path_in, quick_ytdlp_launch,
    set_app_data_dir, set_ytdlp_launch, ytdlp_launch_args, ytdlp_tokio_command,
};
pub use playback_ticker::spawn_playback_ticker;
pub use sound_profiles::spawn_sound_profile_watcher;
pub use tray::setup_tray_and_window_events;
pub use update_checker::spawn_update_checker;
