//! All integration tests of this crate except `desktop_smoke_test`, linked as one binary: one module
//! per area. Each test binary links the whole of Tauri, so a separate one per file made CI slow.
//! Add a new test file next to this one and declare it here.

mod app_state_test;
mod audio_report_test;
mod autoeq_dto_test;
mod autoplay_test;
mod backup_file_test;
mod command_error_test;
mod commands_dto_test;
mod damaged_library_test;
mod downloads_command_test;
mod dropped_files_test;
mod export_command_test;
mod file_and_lock_helpers_test;
mod file_commands_test;
mod font_list_test;
mod health_test;
mod install_identity_test;
mod ipc_contract_test;
mod library_folders_test;
mod library_refresh_test;
mod logging_test;
mod loudness_stamp_test;
mod lyrics_path_test;
mod maintenance_test;
mod media_protocol_test;
mod paths_contract_test;
mod platform_env_test;
mod playable_source_test;
mod playback_ticker_test;
mod portable_updater_test;
mod queue_downloads_test;
mod queue_index_test;
mod queue_item_id_test;
mod queue_saver_test;
mod queue_uris_test;
mod radio_covers_test;
mod recap_export_test;
mod saver_close_test;
mod search_integrations_test;
mod security_config_test;
mod server_plays_test;
mod session_restore_test;
mod sign_in_test;
mod sound_discovery_test;
mod sound_profiles_test;
mod theme_file_test;
mod themes_media_test;
mod tools_test;
mod update_on_quit_test;
mod updates_test;
mod uploads_test;
mod window_activity_test;
mod window_config_test;
mod windows_compat_test;
mod ytdlp_downloads_test;
mod ytdlp_staging_test;

/// Cargo does not pick up files in this folder by itself: without a `mod` line above, their tests
/// would never run and nothing would say so.
#[test]
fn every_test_file_is_declared() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/it");
    let declared = include_str!("main.rs");
    let missing: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter_map(|name| name.strip_suffix(".rs").map(str::to_string))
        .filter(|module| module != "main")
        .filter(|module| {
            !declared
                .lines()
                .any(|line| line == format!("mod {module};"))
        })
        .collect();
    assert!(
        missing.is_empty(),
        "declare in tests/it/main.rs: {missing:?}"
    );
}
