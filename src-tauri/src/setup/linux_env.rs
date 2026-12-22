//! Compatibility re-exports delegating to [`crate::platform::env`].

pub use crate::platform::env::{
    app_data_dir, configure_webview as configure_linux_webview, current_ytdlp_launch,
    find_executable_path_in_path, host_command, host_path_without_appdir, host_tokio_command,
    init_environment as init_linux_environment, is_executable_file, is_ytdlp_available,
    lower_child_priority, managed_deno_path_in, managed_tools_dir_in, managed_ytdlp_path_in,
    quick_ytdlp_launch, set_app_data_dir, set_ytdlp_launch, ytdlp_launch_args, ytdlp_tokio_command,
    JsRuntimeKind, YtDlpLaunch,
};

#[cfg(target_os = "linux")]
pub use crate::platform::env::{
    appimage_gst_registry_path, bundled_gst_plugins_dir, bundled_gst_scanner,
    sanitize_host_env_from_iter, strip_appimage_env, strip_appimage_env_tokio,
};
