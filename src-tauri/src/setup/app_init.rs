//! Initialisation of the app state, the database and the integration clients.
//!
//! Runs on the main thread before the window shows, so only what the first screen needs happens
//! here. Everything else belongs to `startup_tasks`.

use super::damaged_library::{StartError, open_or_go_back, question};
use super::restore::{apply_startup_audio_settings, restore_startup_state};
use super::startup_tasks::spawn_startup_tasks;
use crate::AppState;
use crate::commands::playback::{ActiveRadioContext, HostPlaybackBridge, RadioRuntimeState};
use crate::commands::queue::QueueSaver;
use crate::media_protocol::CoverVersions;
use crate::setup::session::SessionSaver;
use crate::setup::sound_analysis::{SOUND_ANALYSIS_SETTING, SoundAnalysis};
use crate::setup::sound_profiles::SoundProfiles;
use crate::setup::tempo_analysis::{TEMPO_ANALYSIS_SETTING, TempoAnalysis};
use crate::setup::tray::setup_tray_and_window_events;
use crate::state::{AppStateInner, LibraryJobs, MediaIntegrations, ProviderRuntime, SettingsCache};
use audio_engine::AudioEngine;
use downloads::DownloadManager;
use library::LibraryScanner;
use metadata::autoeq::AutoEqCatalogClient;
use metadata::{CoverArtArchiveClient, LastFmClient, ListenBrainzClient, MusicBrainzClient};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, RwLock};
use storage::Database;
use tauri::Manager;
use tracing::info;

/// File name of the library database in the app data directory.
pub const DATABASE_FILE: &str = "auralune_library.db";
/// Backend setting that switches play-event recording on (default) or off.
pub const LISTENING_HISTORY_SETTING: &str = "listening_history_enabled";
/// Backend setting that enables/disables OS desktop notifications on track playback (default on).
pub const DESKTOP_NOTIFICATIONS_SETTING: &str = "desktop_notifications_enabled";
/// Append similar library tracks when the queue runs out (on unless set to "false").
pub const AUTOPLAY_SETTING: &str = "autoplay_enabled";

/// Notes how large the screen is, which is as large as a wallpaper ever needs to be.
fn record_screen_size(app: &tauri::App) {
    let Ok(monitors) = app.available_monitors() else {
        return;
    };
    let (width, height) = monitors.iter().fold((0, 0), |(width, height), monitor| {
        let size = monitor.size();
        (size.width.max(width), size.height.max(height))
    });
    crate::media_cache::init_screen_size(width, height);
}

fn init_storage_and_paths(
    app: &tauri::App,
    rt: &tokio::runtime::Runtime,
) -> Result<(PathBuf, PathBuf, Database), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir().map_err(|e| {
        let msg = format!("The app data directory is missing: {e}");
        crate::setup::fatal::report_fatal_startup_error(&msg);
        msg
    })?;
    if let Err(e) = fs::create_dir_all(&data_dir) {
        let msg = format!("Cannot create the directory {}: {e}", data_dir.display());
        crate::setup::fatal::report_fatal_startup_error(&msg);
        return Err(msg.into());
    }
    let cache_dir = data_dir.join("cache");
    crate::media_protocol::init_app_data_dir(data_dir.clone());
    crate::media_cache::init_thumbnail_cache_dir(cache_dir.join("thumbs"));
    record_screen_size(app);

    let opened = rt.block_on(open_or_go_back(&data_dir, |copy| {
        crate::platform::dialogs::ask_at_startup(&question(copy), "Go back")
    }));
    let db = match opened {
        Ok(db) => db,
        // An error here would make Tauri panic, but closing is what the listener has just chosen.
        Err(e @ StartError::Declined) => {
            info!("{e}");
            crate::logging::flush();
            std::process::exit(0);
        }
        Err(e) => {
            let db_path = data_dir.join(DATABASE_FILE);
            let msg = format!("Failed to open the database {}: {e}", db_path.display());
            crate::setup::fatal::report_fatal_startup_error(&msg);
            return Err(msg.into());
        }
    };

    Ok((data_dir, cache_dir, db))
}

/// Starts the media controls, Discord and the control socket. None of them is waited for.
fn start_integrations(
    app: &tauri::App,
    rt: &tokio::runtime::Runtime,
    engine: &Arc<AudioEngine>,
    host_bridge: &Arc<HostPlaybackBridge>,
    settings: &HashMap<String, String>,
) -> MediaIntegrations {
    let media_controls = desktop_integration::start_media_controls_in_background(
        rt.handle(),
        engine.clone(),
        host_bridge.clone(),
        crate::platform::env::main_window_raw_handle(app),
    );
    let discord_rpc = desktop_integration::DiscordRpcController::start(
        Some(rt.handle()),
        settings
            .get("discord_rpc_enabled")
            .is_none_or(|value| value == "true"),
        settings.get("discord_rpc_client_id").cloned(),
    );
    let control_ipc = Arc::new(desktop_integration::ControlIpcServer::with_bridge(
        engine.clone(),
        host_bridge.clone(),
    ));
    control_ipc.start(rt);

    MediaIntegrations {
        media_controls,
        discord_rpc: Some(discord_rpc),
        discord_covers: Arc::default(),
        control_ipc: Some(control_ipc),
        mpris_volume: Arc::default(),
        metadata_seq: AtomicU64::default(),
    }
}

/// What startup has prepared before the shared state can be put together.
struct AppStateParts<'a> {
    rt: Arc<tokio::runtime::Runtime>,
    engine: Arc<AudioEngine>,
    db: Arc<Database>,
    data_dir: &'a Path,
    cache_dir: &'a Path,
    integrations: MediaIntegrations,
    providers: ProviderRuntime,
    settings: &'a HashMap<String, String>,
    restored_radio: Option<ActiveRadioContext>,
}

fn build_app_state(parts: AppStateParts<'_>) -> AppState {
    let AppStateParts {
        rt,
        engine,
        db,
        data_dir,
        cache_dir,
        integrations,
        providers,
        settings,
        restored_radio,
    } = parts;
    let radio = Arc::new(Mutex::new(RadioRuntimeState {
        active: restored_radio,
        latest_tag: None,
        latest_cover: None,
    }));
    library::set_worker_init_hook(crate::platform::env::lower_current_thread_priority);
    let scanner = Arc::new(LibraryScanner::new(cache_dir));

    let queue_saver = QueueSaver::spawn(&rt, engine.clone(), db.clone());
    let download_saver = queue_saver.clone();
    let cover_archive = Arc::new(CoverArtArchiveClient::new(cache_dir));

    AppState::new(AppStateInner {
        sound_profiles: SoundProfiles::new(engine.clone(), db.clone()),
        queue_saver,
        session_saver: SessionSaver::spawn(&rt, engine.clone(), db.clone(), radio.clone()),
        ytdlp_downloads: Arc::new(
            crate::commands::ytdlp_downloads::YtDlpDownloadManager::new(
                db.clone(),
                scanner.clone(),
            )
            .with_youtube_cookies(crate::commands::integrations::search::youtube_cookies_file(
                data_dir,
            ))
            .with_queue(engine.clone(), move || download_saver.request_save())
            .with_cover_stores(cover_archive.clone()),
        ),
        mb: Arc::new(MusicBrainzClient::new()),
        cover_archive,
        autoeq: AutoEqCatalogClient::new(cache_dir),
        listenbrainz: ListenBrainzClient::new(),
        lastfm: LastFmClient::new(),
        acoustid: metadata::AcoustidClient::default(),
        downloads: DownloadManager::new(),
        radio,
        last_status: RwLock::default(),
        settings: SettingsCache::from_settings(settings),
        integrations,
        command_turn: tokio::sync::Mutex::new(()),
        jobs: LibraryJobs::default(),
        providers,
        sound_analysis: Arc::new(SoundAnalysis::new(
            settings
                .get(SOUND_ANALYSIS_SETTING)
                .is_none_or(|value| value != "false"),
        )),
        tempo_analysis: Arc::new(TempoAnalysis::new(
            settings
                .get(TEMPO_ANALYSIS_SETTING)
                .is_none_or(|value| value != "false"),
        )),
        text_encoder: Arc::default(),
        window_revealed: AtomicBool::new(false),
        window_activity: Default::default(),
        waveform_cache: Arc::default(),
        audio_reports: Default::default(),
        engine,
        cover_versions: CoverVersions::default(),
        db,
        scanner,
        rt,
    })
}

/// Initialises the database, helper services, session state and the system tray.
pub fn init_app(
    app: &mut tauri::App,
    rt: Arc<tokio::runtime::Runtime>,
    engine: Arc<AudioEngine>,
    launch_started: std::time::Instant,
) -> Result<(), Box<dyn std::error::Error>> {
    let init_started = std::time::Instant::now();
    let (data_dir, cache_dir, db) = init_storage_and_paths(app, &rt)?;
    engine.set_defer_eos(true);

    let (saved_queue, settings) =
        rt.block_on(async { tokio::join!(db.load_queue_state(), db.list_app_settings()) });
    let saved_queue = saved_queue.ok().flatten();
    if let Some(queue) = &saved_queue {
        info!(
            "Loaded the saved queue state ({} tracks)",
            queue.items.len()
        );
    }
    let settings = settings.unwrap_or_default();

    let saved_volume = apply_startup_audio_settings(&engine, &settings);
    let restored = rt.block_on(restore_startup_state(
        &db,
        &engine,
        &settings,
        saved_queue,
        saved_volume,
    ));
    crate::platform::env::set_app_data_dir(data_dir.clone());

    let host_bridge = Arc::new(HostPlaybackBridge::new(engine.clone()));
    let integrations = start_integrations(app, &rt, &engine, &host_bridge, &settings);
    let app_state = build_app_state(AppStateParts {
        rt,
        engine: engine.clone(),
        db: Arc::new(db),
        data_dir: &data_dir,
        cache_dir: &cache_dir,
        integrations,
        providers: ProviderRuntime::new(&settings, data_dir.clone()),
        settings: &settings,
        restored_radio: restored.radio,
    });
    host_bridge.attach(app_state.clone(), app.handle().clone());

    {
        let resolver_state = app_state.clone();
        engine.set_stream_uri_resolver(Box::new(move |logical_uri| {
            crate::commands::integrations::resolve_provider_uri_blocking(
                &resolver_state,
                logical_uri,
            )
        }));
    }

    crate::setup::autoplay::install_next_hook(&app_state);
    app_state
        .sound_analysis
        .start(app_state.db.clone(), app_state.rt.handle().clone());
    app_state
        .tempo_analysis
        .start(app_state.db.clone(), app_state.rt.handle().clone());
    let _ = app_state.providers.events.set(app.handle().clone());
    app_state
        .ytdlp_downloads
        .set_app_handle(app.handle().clone());
    app.manage(app_state.clone());
    app.manage(domain::window::MiniPlayerMemory::default());
    crate::setup::window_layout::restore(app, &settings);
    spawn_startup_tasks(
        app.handle().clone(),
        &app_state,
        settings,
        restored.item,
        data_dir,
    );
    setup_tray_and_window_events(app)?;
    crate::platform::env::configure_webview(app);

    info!(
        "app_init finished in {} ms ({} ms since launch)",
        init_started.elapsed().as_millis(),
        launch_started.elapsed().as_millis()
    );

    Ok(())
}
