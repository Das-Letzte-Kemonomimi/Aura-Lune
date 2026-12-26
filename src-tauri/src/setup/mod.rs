//! App initialisation and lifecycle (app state, tray, lifecycle).

pub mod app_init;
pub mod autoplay;
pub mod background_covers;
pub mod damaged_library;
mod database_swap;
pub mod fatal;
mod idle_worker;
pub mod library_watcher;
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
pub use playback_ticker::spawn_playback_ticker;
pub use sound_profiles::spawn_sound_profile_watcher;
pub use tray::setup_tray_and_window_events;
pub use update_checker::spawn_update_checker;
