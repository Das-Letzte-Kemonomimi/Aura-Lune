//! App initialisation and lifecycle (Linux environment, app state, tray, lifecycle).

pub mod app_init;
pub mod autoplay;
pub mod background_covers;
pub mod fatal;
pub mod linux_env;
pub mod playback_ticker;
pub mod session;
pub mod shutdown;
pub mod silence_trim;
pub mod tray;
pub mod update_checker;

pub use app_init::init_app;
pub use background_covers::spawn_background_cover_worker;
pub use linux_env::{
    configure_linux_webview, find_executable_path_in_path, host_command, host_path_without_appdir,
    host_tokio_command, init_linux_environment, is_executable_file, is_ytdlp_available,
    managed_ytdlp_path, managed_ytdlp_path_in, resolve_bundled_ytdlp_executable,
    resolve_ytdlp_executable, set_app_data_dir, set_app_resource_dir, set_preferred_ytdlp_override,
    strip_appimage_env, ytdlp_tokio_command,
};
pub use playback_ticker::spawn_playback_ticker;
pub use tray::setup_tray_and_window_events;
pub use update_checker::spawn_update_checker;
