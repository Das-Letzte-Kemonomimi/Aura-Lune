//! Auralune desktop backend (Tauri 2).
//!
//! ARCHITECTURAL RULE:
//! The audio thread and raw PCM samples are fully isolated from the WebView and the database.
//! Tauri commands only control the player, query state and index the library.

use audio_engine::AudioEngine;
use downloads::DownloadManager;
use library::LibraryScanner;
use metadata::autoeq::AutoEqCatalogClient;
use metadata::{CoverArtArchiveClient, LastFmClient, ListenBrainzClient, MusicBrainzClient};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use storage::Database;
use tauri::Manager;
use tracing::info;

pub mod commands;
pub mod logging;
pub mod media_cache;
pub mod media_protocol;
pub mod platform;
pub mod setup;
pub mod updater;

pub use commands::analysis::*;
pub use commands::autoeq::*;
pub use commands::bookmarks::*;
pub use commands::credits::*;
pub use commands::devices::*;
pub use commands::diagnostics::*;
pub use commands::dialogs::*;
pub use commands::discovery::*;
pub use commands::downloads::*;
pub use commands::dsp::*;
pub use commands::fonts::*;
pub use commands::integrations::*;
pub use commands::library::*;
pub use commands::library_folders::*;
pub use commands::library_refresh::*;
pub use commands::metadata::*;
pub use commands::playback::*;
pub use commands::playlists::*;
pub use commands::queue::*;
pub use commands::recap::*;
pub use commands::renamer::*;
pub use commands::smart_playlists::*;
pub use commands::sound_profiles::*;
pub use commands::stems::*;
pub use commands::system::*;
pub use commands::system_icons::*;
pub use commands::themes::*;
pub use commands::tools::{tools_check_updates, tools_get_status, tools_install, tools_remove};
pub use commands::updates::*;
pub use commands::waveform::*;
pub use commands::ytdlp_downloads::*;

#[derive(Clone)]
pub struct AppState {
    pub engine: Arc<AudioEngine>,
    pub db: Arc<Database>,
    pub scanner: Arc<LibraryScanner>,
    pub rt: Arc<tokio::runtime::Runtime>,
    pub media_controls: Arc<dyn desktop_integration::MediaControls>,
    pub discord_rpc: Option<Arc<desktop_integration::DiscordRpcController>>,
    pub mb: Arc<MusicBrainzClient>,
    pub cover_archive: Arc<CoverArtArchiveClient>,
    /// Online AutoEQ catalog (index and profile downloads, disk cache).
    pub autoeq: Arc<AutoEqCatalogClient>,
    pub listenbrainz: Arc<ListenBrainzClient>,
    pub lastfm: Arc<LastFmClient>,
    pub downloads: Arc<DownloadManager>,
    pub latest_spectrum: Arc<Mutex<Vec<f32>>>,
    /// Consolidated radio stream context, ICY tag, and resolved online cover.
    pub radio: Arc<Mutex<RadioRuntimeState>>,
    /// Bounded cover-URL + temporary-miss cache for Discord Rich Presence.
    pub discord_cover_cache: Arc<std::sync::RwLock<DiscordCoverCache>>,
    pub last_reported_pos_ms: Arc<std::sync::atomic::AtomicU64>,
    /// Last track ID observed by `tick_status` so track switches don't emit false Seeked(0) signals.
    pub last_reported_track_id: Arc<Mutex<Option<String>>>,
    pub control_ipc: Option<Arc<desktop_integration::ControlIpcServer>>,
    pub last_waybar_write: Arc<Mutex<std::time::Instant>>,
    /// The last playback status computed by the ticker (`setup::playback_ticker`).
    pub last_status: Arc<std::sync::RwLock<Option<Arc<PlaybackStatusDto>>>>,
    /// Cache of the `close_to_tray` setting (read when handling window close, without blocking).
    pub close_to_tray: Arc<std::sync::atomic::AtomicBool>,
    /// Cache of the `listening_history_enabled` setting (read every tick, so never from the database).
    pub listening_history_enabled: Arc<std::sync::atomic::AtomicBool>,
    /// Cache of the `desktop_notifications_enabled` setting (checked before spawning `notify-send`).
    pub desktop_notifications_enabled: Arc<std::sync::atomic::AtomicBool>,
    /// Cache of the `autoplay_enabled` setting (read every tick and on every "Next").
    pub autoplay_enabled: Arc<std::sync::atomic::AtomicBool>,
    /// Analyses the library's sound in the background (see `setup::sound_analysis`).
    pub sound_analysis: Arc<setup::sound_analysis::SoundAnalysis>,
    /// Cache of the `app_icon_style` setting (`"lineout"` or `"classic"`).
    pub app_icon_style: Arc<std::sync::RwLock<String>>,
    /// Whether the main window has already been revealed to the Wayland compositor.
    /// Set to `true` on first `reveal_main_window` call or by the safety timer.
    pub window_revealed: Arc<std::sync::atomic::AtomicBool>,
    /// Whether the main window is currently hidden (minimised to tray), throttles ticker emits.
    pub window_hidden: Arc<std::sync::atomic::AtomicBool>,
    /// Coalesces rapid MPRIS volume updates to <= 10 Hz.
    pub mpris_volume: Arc<MprisVolumeCoalescer>,
    /// The only writer of the queue state (see `persist_queue_state`).
    pub queue_saver: QueueSaver,
    /// The only writer of `playback_session_state`.
    pub session_saver: crate::setup::session::SessionSaver,
    /// Loads and saves the sound of each output device.
    pub sound_profiles: Arc<setup::sound_profiles::SoundProfiles>,
    /// Background album cover synchronization worker state & progress.
    pub cover_sync: Arc<setup::background_covers::CoverSyncState>,
    /// Startup / on-demand tag-refresh gate.
    pub tag_refresh: Arc<TagRefreshState>,
    /// One library-wide job at a time (refresh, regrouping) and the last refresh progress.
    pub library_job: Arc<commands::library_refresh::LibraryJobState>,
    /// Shared per-instance in-flight waveform decode deduplication and non-library memory cache.
    pub waveform_cache: Arc<WaveformCacheState>,
    /// Streaming/self-hosted search provider registry (YouTube Music, Navidrome, Jellyfin).
    pub providers: Arc<std::sync::RwLock<Arc<providers::ProviderRegistry>>>,
    /// Currently selected provider ID for the Search tab.
    pub active_search_provider: Arc<std::sync::RwLock<String>>,
    /// User-enabled provider IDs shown in the Search dropdown (`youtube`, `navidrome`, `jellyfin`).
    pub enabled_search_providers: Arc<std::sync::RwLock<Vec<String>>>,
    /// Maps `auralune-provider://...` URIs to cover art URLs for the active queue.
    pub provider_covers: Arc<std::sync::RwLock<std::collections::HashMap<String, String>>>,
    /// Cached & asynchronously enriched metadata / quality pills for remote provider items.
    pub provider_track_meta:
        Arc<std::sync::RwLock<std::collections::HashMap<String, providers::ProviderTrackMeta>>>,
    /// Persistent app data root for provider audio/metadata/artwork caching.
    pub provider_data_dir: std::path::PathBuf,
    /// Shared InnerTube client preserving Guest `VisitorData` + API key bootstrap across reloads.
    pub youtube_innertube: Arc<providers::youtube::innertube::InnerTubeClient>,
    /// Live mirror of `provider_cache_enabled` (read by media protocol & enrichment without DB hits).
    pub provider_cache_enabled: Arc<std::sync::atomic::AtomicBool>,
    /// Live mirror of `provider_cache_max_mb` (used by background cache pruning).
    pub provider_cache_max_mb: Arc<std::sync::atomic::AtomicU64>,
    /// AppHandle hook so background provider enrichment can emit UI update events.
    pub provider_events: Arc<std::sync::OnceLock<tauri::AppHandle>>,
    /// FIFO queue manager for background yt-dlp audio downloads.
    pub ytdlp_downloads: Arc<commands::ytdlp_downloads::YtDlpDownloadManager>,
}

pub fn run() {
    let launch_started = std::time::Instant::now();
    platform::env::init_environment();

    logging::init_logging();

    let rt = Arc::new(
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .worker_threads(4)
            .thread_name("auralune-rt")
            .build()
            .expect("Failed to create the tokio runtime"),
    );
    tauri::async_runtime::set(rt.handle().clone());

    let engine = match AudioEngine::new() {
        Ok(e) => Arc::new(e),
        Err(err) => {
            setup::fatal::report_fatal_startup_error(&format!(
                "Failed to initialise the audio engine (GStreamer): {err}"
            ));
            std::process::exit(1);
        }
    };

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol(
            media_protocol::MEDIA_SCHEME,
            media_protocol::handle_request,
        )
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            info!(
                "Another Auralune instance was started. Args: {:?}, Cwd: {}",
                argv, cwd
            );

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }

            if let Some(state) = app.try_state::<AppState>() {
                state.window_revealed.store(true, Ordering::SeqCst);
                state.window_hidden.store(false, Ordering::SeqCst);
            }

            let files = extract_audio_paths_from_args(&argv, Some(&cwd));
            if !files.is_empty() {
                if let Some(state) = app.try_state::<AppState>() {
                    let state_clone = state.inner().clone();
                    let app_handle = app.clone();
                    let rt = state_clone.rt.clone();
                    rt.spawn(async move {
                        enqueue_and_play_files(files, &state_clone, &app_handle).await;
                    });
                }
            }
        }))
        .setup({
            let rt = rt.clone();
            let engine = engine.clone();
            move |app| setup::init_app(app, rt, engine, launch_started)
        })
        .invoke_handler(tauri::generate_handler![
            list_system_fonts,
            load_file,
            play,
            pause,
            stop,
            seek,
            set_section_loop,
            set_pitch,
            set_tempo,
            set_rate,
            set_dsp_params,
            reset_dsp,
            set_dsp_engine,
            apply_dsp_profile,
            save_dsp_preset,
            list_dsp_presets,
            load_dsp_preset,
            set_volume,
            set_spectrum_enabled,
            get_status,
            set_equalizer_band,
            set_equalizer_bands,
            set_equalizer_enabled,
            set_equalizer_params,
            set_equalizer_preamp,
            set_preamp,
            apply_auto_eq_profile,
            autoeq_catalog_status,
            autoeq_refresh_catalog,
            autoeq_search_catalog,
            autoeq_fetch_profile,
            get_equalizer_presets,
            get_parametric_eq_state,
            set_parametric_eq_state,
            get_parametric_eq_presets,
            parse_equalizer_apo_config,
            get_dynamics_state,
            set_dynamics_state,
            get_dynamics_presets,
            set_replaygain_config,
            apply_auto_replaygain,
            set_crossfeed_config,
            set_silence_trimming_config,
            scan_track_replaygain,
            scan_library_replaygain,
            list_devices,
            list_audio_outputs,
            set_audio_output,
            start_sound_profiles,
            get_sound_profiles,
            remember_sound_profile,
            forget_sound_profile,
            set_bluetooth_codec,
            enable_pro_audio,
            disable_pro_audio,
            set_card_profile,
            save_lyrics_lrc,
            get_app_setting,
            set_app_setting,
            transcode_file,
            scan_library,
            scan_paths,
            refresh_library,
            cancel_library_job,
            get_library_refresh_progress,
            list_library_folders,
            add_library_folder,
            remove_library_folder,
            check_library_folders,
            get_artist_index,
            get_library_summary,
            query_library_tracks,
            get_library_albums_with_stats,
            get_album_tracks,
            get_library_track,
            shuffle_library_query,
            pick_folder,
            pick_files,
            pick_image_file,
            pick_single_audio_file,
            pick_save_destination,
            pick_custom_file,
            open_containing_folder,
            open_external_url,
            get_sample_track,
            get_app_version,
            get_library_tracks,
            get_library_albums,
            save_bookmark,
            get_bookmark,
            delete_bookmark,
            update_mpris_metadata,
            list_themes,
            get_active_theme,
            set_active_theme,
            update_theme_background,
            export_theme_json,
            import_theme_json,
            upload_background_image,
            search_musicbrainz_releases,
            fetch_and_apply_cover,
            auto_fetch_album_cover,
            trigger_background_cover_fetch,
            get_cover_sync_progress,
            search_cover_candidates,
            apply_cover_url,
            apply_custom_cover_file,
            apply_custom_cover_data,
            get_track_cover,
            get_queue,
            get_queue_shuffle_order,
            set_queue,
            extend_and_play_queue,
            add_to_queue,
            add_items_to_queue,
            add_uris_to_queue,
            add_next_to_queue,
            remove_from_queue,
            remove_queue_items,
            reorder_queue,
            move_queue_items,
            move_shuffle_items,
            cleanup_queue,
            clear_queue,
            restore_queue_items,
            play_queue_index,
            play_next,
            play_previous,
            set_loop_mode,
            toggle_shuffle,
            set_shuffle,
            set_active_track,
            toggle_stop_after_current,
            ytdlp_probe_url,
            ytdlp_enqueue,
            ytdlp_enqueue_provider_items,
            ytdlp_cancel,
            ytdlp_list_jobs,
            ytdlp_clear_finished,
            open_downloads_window,
            create_playlist,
            update_playlist_details,
            set_playlist_pinned,
            save_queue_as_playlist,
            load_radio_stream,
            upload_radio_cover,
            delete_radio_cover,
            delete_playlist,
            list_playlists,
            add_track_to_playlist,
            add_tracks_to_playlist,
            remove_track_from_playlist,
            remove_tracks_from_playlist,
            move_playlist_tracks,
            replace_playlist_tracks,
            duplicate_playlist,
            set_playlist_cover,
            clear_playlist_cover,
            insert_track_into_playlist,
            get_playlist_tracks,
            list_smart_playlists,
            save_smart_playlist,
            delete_smart_playlist,
            match_smart_playlist,
            get_song_credits,
            get_sound_analysis_status,
            set_sound_analysis_enabled,
            start_song_radio,
            describe_playlist,
            create_playlist_from_tracks,
            get_lyrics,
            set_mini_player_mode,
            toggle_favorite,
            get_recap,
            get_track_listening_stats,
            save_recap_image,
            clear_listening_history,
            reset_track_plays,
            set_reverb_params,
            set_app_icon_style,
            get_app_icon_style,
            detect_track_key_bpm,
            save_track_key_bpm,
            set_track_rating,
            get_track_metadata,
            update_track_metadata,
            identify_track_fingerprint,
            parse_cue_sheet_content,
            show_desktop_notification,
            export_playlist_m3u8,
            import_playlist_m3u8,
            export_profile_backup,
            import_profile_backup,
            validate_listenbrainz_token,
            submit_listenbrainz_playing_now,
            submit_listenbrainz_listen,
            add_download_job,
            cancel_download_job,
            list_download_jobs,
            set_stereo_widener,
            set_limiter_enabled,
            set_bass_boost,
            reset_clip_indicator,
            set_crossfade_duration,
            get_default_music_dir,
            get_discord_rpc_status,
            set_discord_rpc_enabled,
            set_discord_rpc_client_id,
            search_providers_list,
            search_set_active_provider,
            search_set_provider_enabled,
            search_browse_categories,
            search_fetch_category_covers,
            search_browse_category_detail,
            search_get_user_library,
            search_clear_stream_cache,
            search_get_cache_stats,
            search_update_cache_settings,
            search_set_youtube_quality,
            search_get_queue_provider_meta,
            search_query,
            search_get_collection,
            server_track_state,
            server_set_favorite,
            server_set_rating,
            server_playlists,
            server_create_playlist,
            server_add_to_playlist,
            server_remove_from_playlist,
            server_rename_playlist,
            server_delete_playlist,
            search_play_items,
            search_queue_items,
            search_configure_navidrome,
            search_configure_jellyfin,
            search_sign_in_youtube,
            search_open_youtube_auth_browser,
            search_import_youtube_browser_cookies,
            search_provider_sign_out,
            tools_get_status,
            tools_install,
            tools_remove,
            tools_check_updates,
            get_track_bookmarks,
            add_track_bookmark,
            update_track_bookmark,
            delete_track_bookmark,
            delete_all_track_bookmarks,
            find_duplicate_tracks,
            delete_track_record,
            preview_rename_tracks,
            execute_rename_tracks,
            lastfm_get_auth_url,
            lastfm_fetch_session,
            lastfm_validate_session,
            lastfm_update_now_playing,
            lastfm_scrobble,
            get_audio_system_health,
            set_audio_buffer_duration_ms,
            get_audio_buffer_duration_ms,
            set_dsp_block_size,
            get_dsp_block_size,
            get_analysis_capabilities,
            list_ai_models,
            delete_ai_model,
            download_ai_model,
            detect_track_chords,
            get_cached_chords,
            save_chord_overrides,
            export_chords_file,
            detect_track_transcription,
            get_cached_transcription,
            export_transcription_midi,
            get_track_waveform,
            start_stem_separation,
            get_track_stems,
            load_track_stems,
            set_stem_mixer_state,
            get_stem_mixer_state,
            list_model_packs,
            create_stem_project,
            list_stem_projects,
            get_stem_project,
            delete_stem_project,
            rename_stem_project,
            save_stem_project_mix,
            get_stem_project_mixes,
            load_stem_project,
            restore_original_track,
            apply_stem_project_mix,
            get_stem_project_live_mix,
            export_stem_project_zip,
            get_build_info,
            get_cached_update_info,
            check_for_update,
            install_update,
            restart_after_update,
            reveal_main_window,
            get_log_status,
            set_verbose_logging,
            get_diagnostic_report,
            export_diagnostic_logs,
            open_logs_folder,
            clear_diagnostic_logs,
            log_frontend_error,
        ])
        .build(tauri::generate_context!())
        .expect("Error while running the Tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                setup::shutdown::on_exit(app);
            }
        });
}
