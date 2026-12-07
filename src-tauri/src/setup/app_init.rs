//! Initialisation of app state, the SQLite database, integration clients, the session and initial playback.

use crate::commands::library::TagRefreshState;
use crate::commands::library_refresh::LibraryJobState;
use crate::commands::playback::{
    enqueue_and_play_files, extract_audio_paths_from_args, resolve_or_extract_sample_track,
    ActiveRadioContext, DiscordCoverCache, MprisVolumeCoalescer, RadioRuntimeState,
};
use crate::commands::queue::QueueSaver;
use crate::commands::system_icons::{normalize_icon_style, update_system_icons};
use crate::commands::waveform::WaveformCacheState;
use crate::setup::background_covers::CoverSyncState;
use crate::setup::tray::setup_tray_and_window_events;
use crate::AppState;
use audio_engine::AudioEngine;
use domain::queue::QueueItem;
use domain::{ParametricEqState, PlaybackState};
use downloads::DownloadManager;
use dsp_api::{DspEngine, DspParams};
use library::LibraryScanner;
use metadata::{CoverArtArchiveClient, LastFmClient, ListenBrainzClient, MusicBrainzClient};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::Database;
use tauri::Manager;
use tracing::info;

/// Setting key for the last volume (0.0–1.0); written on quit, read on start-up.
pub const VOLUME_SETTING_KEY: &str = "playback_volume";
/// Backend setting that switches play-event recording on (default) or off.
pub const LISTENING_HISTORY_SETTING: &str = "listening_history_enabled";
/// Append similar library tracks when the queue runs out (on unless set to "false").
pub const AUTOPLAY_SETTING: &str = "autoplay_enabled";

/// Saved radio station metadata nested inside `playback_session_state`.
#[derive(serde::Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SavedRadioStation {
    pub id: Option<String>,
    pub name: Option<String>,
    #[serde(alias = "cover_url")]
    pub cover_url: Option<String>,
    #[serde(alias = "discord_cover_url")]
    pub discord_cover_url: Option<String>,
}

/// Persisted `playback_session_state` payload deserialized on startup.
#[derive(serde::Deserialize, Debug, Default)]
pub struct SavedSessionState {
    pub volume: Option<f64>,
    pub position_ms: Option<u64>,
    pub uri: Option<String>,
    pub track_id: Option<i64>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub radio_station: Option<SavedRadioStation>,
}

/// Distinguishes persisted radio sessions from local/demo sessions so internet
/// streams are never replaced by the first library track on startup.
pub fn is_radio_session_state(session: &SavedSessionState, uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.starts_with("auralune-provider://") {
        return false;
    }
    trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || session.radio_station.is_some()
        || session.album.as_deref() == Some("Internet Radio")
}

/// Builds the restored radio `QueueItem` and `ActiveRadioContext` from a saved session.
pub fn restore_radio_session_item(
    session: &SavedSessionState,
    uri: &str,
) -> (QueueItem, ActiveRadioContext) {
    let clean_non_url = |opt: &Option<String>| {
        opt.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with("http://") && !s.starts_with("https://"))
            .map(str::to_string)
    };

    let station_name = session
        .radio_station
        .as_ref()
        .and_then(|r| clean_non_url(&r.name))
        .or_else(|| {
            clean_non_url(&session.artist).filter(|a| a != "Unknown Artist" && a != "Local File")
        })
        .or_else(|| clean_non_url(&session.title))
        .unwrap_or_else(|| "Internet Radio".to_string());

    let station_id = session
        .radio_station
        .as_ref()
        .and_then(|r| r.id.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("restored-radio")
        .to_string();

    let default_cover_url = session
        .radio_station
        .as_ref()
        .and_then(|r| r.cover_url.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let default_discord_cover_url = session
        .radio_station
        .as_ref()
        .and_then(|r| r.discord_cover_url.as_deref())
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
        .map(str::to_string);

    let queue_item = QueueItem {
        id: crate::commands::queue::new_queue_item_id("radio"),
        track_id: None,
        uri: uri.to_string(),
        title: station_name.clone(),
        artist: station_name.clone(),
        album: Some("Internet Radio".to_string()),
        duration_ms: 0,
    };

    let ctx = ActiveRadioContext {
        stream_id: crate::commands::playback::next_stream_id(),
        tag_seq: 0,
        station_id,
        station_name,
        stream_url: uri.to_string(),
        default_cover_url,
        default_discord_cover_url,
    };

    (queue_item, ctx)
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
    let db_path = data_dir.join("auralune_library.db");
    let cache_dir = data_dir.join("cache");
    crate::media_protocol::init_app_data_dir(data_dir.clone());
    crate::media_cache::init_thumbnail_cache_dir(cache_dir.join("thumbs"));

    let db = match rt.block_on(Database::open(&db_path)) {
        Ok(db) => db,
        Err(e) => {
            let msg = format!("Failed to open the database {}: {}", db_path.display(), e);
            crate::setup::fatal::report_fatal_startup_error(&msg);
            return Err(msg.into());
        }
    };

    Ok((data_dir, cache_dir, db))
}

fn apply_startup_audio_settings(
    engine: &AudioEngine,
    settings: &HashMap<String, String>,
) -> Option<f64> {
    let eq_enabled = settings
        .get("eq_enabled_on_startup")
        .is_some_and(|val| val == "true");
    engine.set_equalizer_enabled(eq_enabled);

    // Restore the parametric EQ exactly as the user left it (fresh profile keeps PEQ bypassed).
    if let Some(saved) = settings
        .get(domain::parametric_eq::PARAMETRIC_EQ_SETTING_KEY)
        .and_then(|json| ParametricEqState::from_saved_json(json))
    {
        match engine.set_parametric_eq_state(&saved) {
            Ok(()) => info!(
                "Restored the saved parametric EQ (enabled={})",
                saved.enabled
            ),
            Err(e) => tracing::warn!("Failed to restore the parametric EQ: {e}"),
        }
    }

    if settings.get("dsp_restore_on_startup").map(String::as_str) == Some("true") {
        if let Some(saved_json) = settings.get("dsp_saved_settings") {
            #[derive(serde::Deserialize)]
            struct SavedDsp {
                engine: String,
                pitch_semitones: f64,
                tempo_ratio: f64,
                rate_ratio: f64,
            }
            if let Ok(saved) = serde_json::from_str::<SavedDsp>(saved_json) {
                let target_engine = DspEngine::from_name(&saved.engine);
                let _ = engine.set_dsp_engine(target_engine);
                if let Ok(params) = DspParams::new(
                    target_engine,
                    saved.pitch_semitones,
                    saved.tempo_ratio,
                    saved.rate_ratio,
                ) {
                    let _ = engine.set_dsp_params(params);
                }
                info!(
                    "Restored the saved DSP settings on start-up: {:?}, pitch={}, tempo={}, rate={}",
                    target_engine,
                    saved.pitch_semitones,
                    saved.tempo_ratio,
                    saved.rate_ratio
                );
            }
        }
    } else {
        let default_engine_setting = settings.get("dsp_default_engine").map(String::as_str);
        let target_engine = DspEngine::from_name(default_engine_setting.unwrap_or_default());
        let _ = engine.set_dsp_engine(target_engine);
        info!(
            "Started the DSP engine in default mode: {:?}",
            target_engine
        );
    }

    if let Some(ms) = settings
        .get("audio_buffer_ms")
        .and_then(|buf_str| buf_str.parse::<u64>().ok())
    {
        let safe_ms = if ms < 250 { 600 } else { ms };
        let _ = engine.set_audio_buffer_duration_ms(safe_ms);
    }

    if let Some(size) = settings
        .get("dsp_block_size")
        .and_then(|block_str| block_str.parse::<usize>().ok())
    {
        let _ = engine.set_dsp_block_size(size);
    }

    // Volume is remembered independently of session restore (written when the app quits).
    let saved_volume = settings
        .get(VOLUME_SETTING_KEY)
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite());
    if let Some(vol) = saved_volume {
        let clamped = vol.clamp(0.0, 1.0);
        let _ = engine.set_volume(clamped);
        info!("Restored the saved volume: {:.2}", clamped);
    }
    saved_volume
}

fn push_paused_mpris(
    rt: &tokio::runtime::Runtime,
    mpris: &Option<Arc<desktop_integration::MprisController>>,
    queue_item: &QueueItem,
    duration_ms: u64,
) {
    let Some(ref m) = mpris else {
        return;
    };
    let m_clone = m.clone();
    let track_info = desktop_integration::MprisTrackInfo {
        title: queue_item.title.clone(),
        artist: queue_item.artist.clone(),
        album: queue_item.album.clone().unwrap_or_default(),
        duration_ms,
        art_url: None,
    };
    rt.spawn(async move {
        m_clone.update_track(track_info).await;
        m_clone.update_playback_status(PlaybackState::Paused).await;
    });
}

fn restore_playback_session(
    rt: &tokio::runtime::Runtime,
    db: &Database,
    engine: &AudioEngine,
    data_dir: &Path,
    settings: &HashMap<String, String>,
    saved_volume: Option<f64>,
    mpris: &Option<Arc<desktop_integration::MprisController>>,
) -> Option<ActiveRadioContext> {
    let should_restore_session = settings
        .get("restore_session_on_startup")
        .map(String::as_str)
        != Some("false");
    let mut restored_radio: Option<ActiveRadioContext> = None;

    if should_restore_session {
        if let Some(session_json) = settings.get("playback_session_state") {
            if let Ok(session) = serde_json::from_str::<SavedSessionState>(session_json) {
                // Migration: volume from the saved session only when there is no separate setting yet.
                if let Some(vol) = session.volume.filter(|_| saved_volume.is_none()) {
                    let clamped = vol.clamp(0.0, 1.0);
                    let _ = engine.set_volume(clamped);
                    info!(
                        "Restored the saved session volume: {:.2} ({:.1} dB)",
                        clamped,
                        if clamped <= 0.0001 {
                            -100.0
                        } else {
                            20.0 * clamped.log10()
                        }
                    );
                }

                if let Some(ref uri) = session.uri {
                    if !uri.is_empty() {
                        if is_radio_session_state(&session, uri) {
                            let (queue_item, radio_ctx) = restore_radio_session_item(&session, uri);
                            engine.set_active_item(queue_item.clone());
                            if let Err(e) = engine.load_uri(uri) {
                                tracing::warn!(
                                    "Failed to load the session radio stream into the pipeline: {}",
                                    e
                                );
                            }
                            restored_radio = Some(radio_ctx);
                            push_paused_mpris(rt, mpris, &queue_item, 0);
                        } else {
                            let track_and_album = rt.block_on(async {
                                db.get_track_with_album_by_path(uri).await.ok().flatten()
                            });
                            let (track_opt, album_title) = match track_and_album {
                                Some((track, album)) => (Some(track), album),
                                None => (None, session.album.clone()),
                            };

                            let queue_item = if let Some(ref t) = track_opt {
                                QueueItem {
                                    id: format!("track-{}", t.id),
                                    track_id: Some(t.id),
                                    uri: uri.clone(),
                                    title: t.title.clone(),
                                    artist: t.artist.clone(),
                                    album: album_title,
                                    duration_ms: t.duration_ms.max(0) as u64,
                                }
                            } else {
                                QueueItem {
                                    id: crate::commands::queue::new_queue_item_id(
                                        "restored-session",
                                    ),
                                    track_id: session.track_id,
                                    uri: uri.clone(),
                                    title: session.title.clone().unwrap_or_else(|| {
                                        Path::new(uri)
                                            .file_stem()
                                            .and_then(|s| s.to_str())
                                            .unwrap_or("Restored Track")
                                            .to_string()
                                    }),
                                    artist: session
                                        .artist
                                        .clone()
                                        .unwrap_or_else(|| "Unknown Artist".to_string()),
                                    album: session.album.clone(),
                                    duration_ms: session.duration_ms.unwrap_or(0),
                                }
                            };

                            // Check whether the old session's track is the demo while the library has user tracks.
                            let is_provider_uri = uri.trim().starts_with("auralune-provider://");
                            let is_demo_session = !is_provider_uri
                                && (session.title.as_deref() == Some("Skrzydła Białe")
                                    || uri.contains("Skrzydła Białe")
                                    || session.track_id.is_none());

                            let has_user_tracks = rt
                                .block_on(db.count_tracks())
                                .map(|n| n > 0)
                                .unwrap_or(false);

                            if is_demo_session && has_user_tracks && track_opt.is_none() {
                                if let Some((first_track, first_album)) =
                                    rt.block_on(db.first_track_with_album()).ok().flatten()
                                {
                                    let user_queue_item = QueueItem {
                                        id: format!("track-{}", first_track.id),
                                        track_id: Some(first_track.id),
                                        uri: first_track.path.clone(),
                                        title: first_track.title,
                                        artist: first_track.artist,
                                        album: first_album,
                                        duration_ms: first_track.duration_ms.max(0) as u64,
                                    };
                                    engine.set_active_item(user_queue_item);
                                    if let Err(e) = engine.load_uri(&first_track.path) {
                                        tracing::warn!(
                                            "Failed to load the user's file into the pipeline: {}",
                                            e
                                        );
                                    }
                                }
                            } else {
                                engine.set_active_item(queue_item.clone());

                                if is_provider_uri {
                                    // Defer network/yt-dlp resolution until the user presses Play so startup never blocks.
                                    if let Some(pos) = session.position_ms.filter(|&p| p > 0) {
                                        let _ = engine.seek(Duration::from_millis(pos));
                                    }
                                } else if let Err(e) = engine.load_uri(uri) {
                                    tracing::warn!(
                                        "Failed to load the session file into the pipeline: {}",
                                        e
                                    );
                                } else if let Some(pos) = session.position_ms {
                                    if pos > 0 {
                                        let _ = engine.seek(Duration::from_millis(pos));
                                    }
                                }

                                push_paused_mpris(rt, mpris, &queue_item, queue_item.duration_ms);
                            }
                        }
                    }
                }
            }
        }
    }

    // Demo track when the library is empty
    if engine.current_queue_item().is_none() {
        let track_count = rt.block_on(db.count_tracks()).unwrap_or(0);
        if track_count == 0 {
            if let Some(sample) = resolve_or_extract_sample_track(data_dir) {
                info!(
                    "No tracks in the library, loaded the default test track: {} ({})",
                    sample.title, sample.artist
                );
                let queue_item = QueueItem {
                    id: "default-sample-track-skrzydla-biale".to_string(),
                    track_id: None,
                    uri: sample.path.clone(),
                    title: sample.title.clone(),
                    artist: sample.artist.clone(),
                    album: sample.album.clone(),
                    duration_ms: sample.duration_ms,
                };
                engine.set_active_item(queue_item.clone());
                if let Err(e) = engine.load_uri(&sample.path) {
                    tracing::warn!("Failed to load the test track into the pipeline: {}", e);
                }
                push_paused_mpris(rt, mpris, &queue_item, queue_item.duration_ms);
            }
        }
    }

    restored_radio
}

#[allow(clippy::too_many_arguments)]
fn build_app_state(
    rt: Arc<tokio::runtime::Runtime>,
    engine: Arc<AudioEngine>,
    db: Arc<Database>,
    cache_dir: &Path,
    mpris: Option<Arc<desktop_integration::MprisController>>,
    settings: &HashMap<String, String>,
    restored_radio: Option<ActiveRadioContext>,
    icon_style: &str,
    providers_registry: Arc<providers::ProviderRegistry>,
    active_search_provider: String,
    enabled_search_providers: Vec<String>,
    provider_data_dir: PathBuf,
    youtube_innertube: Arc<providers::youtube::innertube::InnerTubeClient>,
) -> AppState {
    let (provider_cache_enabled, provider_cache_max_mb) =
        crate::commands::integrations::search::cache_meta::parse_cache_policy(settings);
    let discord_enabled = settings
        .get("discord_rpc_enabled")
        .map(|v| v == "true")
        .unwrap_or(true);
    let discord_client_id = settings.get("discord_rpc_client_id").cloned();

    let discord_rpc = Some(desktop_integration::DiscordRpcController::start(
        Some(rt.handle()),
        discord_enabled,
        discord_client_id,
    ));

    let control_ipc = {
        let server = Arc::new(desktop_integration::ControlIpcServer::new(engine.clone()));
        server.start(&rt);
        Some(server)
    };

    let queue_saver = QueueSaver::spawn(&rt, engine.clone(), db.clone());

    AppState {
        engine,
        db,
        queue_saver,
        scanner: Arc::new(LibraryScanner::new(cache_dir)),
        rt,
        mpris,
        discord_rpc,
        mb: Arc::new(MusicBrainzClient::new()),
        cover_archive: Arc::new(CoverArtArchiveClient::new(cache_dir)),
        listenbrainz: Arc::new(ListenBrainzClient::new()),
        lastfm: Arc::new(LastFmClient::new()),
        downloads: Arc::new(DownloadManager::new()),
        latest_spectrum: Arc::new(Mutex::new(vec![0.0f32; 16])),
        radio: Arc::new(Mutex::new(RadioRuntimeState {
            active: restored_radio,
            latest_tag: None,
            latest_cover: None,
        })),
        discord_cover_cache: Arc::new(std::sync::RwLock::new(DiscordCoverCache::default())),
        last_reported_pos_ms: Arc::new(std::sync::atomic::AtomicU64::new(0)),
        control_ipc,
        last_waybar_write: Arc::new(Mutex::new(std::time::Instant::now())),
        last_status: Arc::new(std::sync::RwLock::new(None)),
        close_to_tray: Arc::new(std::sync::atomic::AtomicBool::new(
            settings
                .get("close_to_tray")
                .map(|v| v != "false")
                .unwrap_or(true),
        )),
        listening_history_enabled: Arc::new(std::sync::atomic::AtomicBool::new(
            settings
                .get(LISTENING_HISTORY_SETTING)
                .map(|v| v != "false")
                .unwrap_or(true),
        )),
        autoplay_enabled: Arc::new(std::sync::atomic::AtomicBool::new(
            settings
                .get(AUTOPLAY_SETTING)
                .map(|v| v != "false")
                .unwrap_or(true),
        )),
        app_icon_style: Arc::new(std::sync::RwLock::new(
            normalize_icon_style(icon_style).to_string(),
        )),
        window_revealed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        window_hidden: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        mpris_volume: Arc::new(MprisVolumeCoalescer::default()),
        cover_sync: Arc::new(CoverSyncState::default()),
        tag_refresh: Arc::new(TagRefreshState::default()),
        library_job: Arc::new(LibraryJobState::default()),
        waveform_cache: Arc::new(WaveformCacheState::default()),
        providers: Arc::new(std::sync::RwLock::new(providers_registry)),
        active_search_provider: Arc::new(std::sync::RwLock::new(active_search_provider)),
        enabled_search_providers: Arc::new(std::sync::RwLock::new(enabled_search_providers)),
        provider_covers: Arc::new(std::sync::RwLock::new(HashMap::new())),
        provider_track_meta: Arc::new(std::sync::RwLock::new(HashMap::new())),
        provider_data_dir,
        youtube_innertube,
        provider_cache_enabled: Arc::new(std::sync::atomic::AtomicBool::new(
            provider_cache_enabled,
        )),
        provider_cache_max_mb: Arc::new(std::sync::atomic::AtomicU64::new(provider_cache_max_mb)),
        provider_events: Arc::new(std::sync::OnceLock::new()),
    }
}

fn spawn_startup_tasks(
    rt: &tokio::runtime::Runtime,
    app_handle: tauri::AppHandle,
    app_state: &AppState,
    data_dir: PathBuf,
    icon_style: String,
) {
    let bg_db = app_state.db.clone();
    let bg_data_dir = data_dir.clone();
    rt.spawn(async move {
        let Ok(themes) = bg_db.list_themes().await else {
            return;
        };
        for mut theme in themes {
            let Some(raw) = theme
                .background_ref
                .as_deref()
                .filter(|r| r.trim().starts_with("data:"))
                .map(str::to_string)
            else {
                continue;
            };
            let dir = bg_data_dir.clone();
            match tokio::task::spawn_blocking(move || {
                crate::commands::themes::normalize_background_ref_for_storage(&dir, Some(raw))
            })
            .await
            {
                Ok(Ok(Some(url))) => {
                    theme.background_ref = Some(url);
                    if let Err(e) = bg_db.save_theme(&theme).await {
                        tracing::warn!(
                            "Failed to save migrated wallpaper URL for theme '{}': {}",
                            theme.id,
                            e
                        );
                    } else {
                        info!("Migrated inline wallpaper for theme '{}' to file", theme.id);
                    }
                }
                Ok(Ok(None)) => {}
                Ok(Err(e)) => {
                    tracing::warn!(
                        "Skipped invalid inline wallpaper migration for theme '{}': {}",
                        theme.id,
                        e
                    );
                }
                Err(e) => {
                    tracing::warn!("Wallpaper migration task panicked: {e}");
                }
            }
        }
    });

    crate::setup::spawn_playback_ticker(app_handle.clone());
    crate::setup::spawn_update_checker(app_handle.clone());
    crate::setup::spawn_background_cover_worker(app_handle.clone());

    let state_for_tags = app_state.clone();
    let app_handle_for_tags = app_handle.clone();
    rt.spawn(async move {
        crate::commands::library::run_startup_tag_refresh(&state_for_tags, &app_handle_for_tags)
            .await;
    });

    let state_for_ytdlp = app_state.clone();
    let ytdlp_data_dir = data_dir.clone();
    rt.spawn(async move {
        let dir = ytdlp_data_dir.clone();
        let _ = tokio::task::spawn_blocking(move || {
            crate::commands::integrations::search::refresh_ytdlp_resolution_sync(&dir)
        })
        .await;
        let _ = crate::commands::integrations::search::reload_registry_from_db(
            &state_for_ytdlp,
            &ytdlp_data_dir,
        )
        .await;
    });

    let cli_args = std::env::args().collect::<Vec<String>>();
    let initial_files = extract_audio_paths_from_args(&cli_args, None);
    if !initial_files.is_empty() {
        info!("Started Auralune with CLI files: {:?}", initial_files);
        let state_for_cli = app_state.clone();
        let app_handle_for_cli = app_handle.clone();
        rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            enqueue_and_play_files(initial_files, &state_for_cli, &app_handle_for_cli).await;
        });
    }

    // Writing icons and .desktop files and gtk-update-icon-cache does not block window start-up.
    let icon_handle = app_handle.clone();
    rt.spawn_blocking(move || {
        let _ = update_system_icons(&icon_handle, &icon_style);
    });

    // Safety reveal: if the frontend never calls `reveal_main_window` (e.g. WebView stalls),
    // show the window after 1200 ms so the user is never left with an invisible window.
    let safety_handle = app_handle;
    rt.spawn(async move {
        tokio::time::sleep(Duration::from_millis(1200)).await;
        if let Some(state) = safety_handle.try_state::<AppState>() {
            crate::commands::system::reveal_main_window_internal(&safety_handle, state.inner());
        }
    });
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

    // Restore the last playback queue state from the database
    if let Ok(Some(saved_queue)) = rt.block_on(async { db.load_queue_state().await }) {
        info!(
            "Loaded the saved queue state ({} tracks)",
            saved_queue.items.len()
        );
        engine.restore_queue(saved_queue.items, saved_queue.current_index);
        engine.set_loop_mode(saved_queue.loop_mode);
        engine.set_shuffle(saved_queue.shuffle);
    }

    // All settings in one query instead of a dozen blocking reads on the main thread.
    let mut settings = rt.block_on(db.list_app_settings()).unwrap_or_default();
    rt.block_on(
        crate::commands::integrations::search::secrets::hydrate_and_migrate_provider_secrets(
            &db,
            &data_dir,
            &mut settings,
            &crate::commands::integrations::search::PROVIDER_SECRET_KEYS,
        ),
    );
    let mpris = rt.block_on(async {
        match desktop_integration::MprisController::start(engine.clone()).await {
            Ok(controller) => {
                info!("Initialised the MPRIS D-Bus service: org.mpris.MediaPlayer2.auralune");
                Some(Arc::new(controller))
            }
            Err(e) => {
                tracing::warn!("MPRIS D-Bus unavailable in this session: {}", e);
                None
            }
        }
    });

    let saved_volume = apply_startup_audio_settings(&engine, &settings);
    let restored_radio = restore_playback_session(
        &rt,
        &db,
        &engine,
        &data_dir,
        &settings,
        saved_volume,
        &mpris,
    );

    let db = Arc::new(db);
    match rt.block_on(db.fail_interrupted_stem_projects()) {
        Ok(n) if n > 0 => info!("Marked {} interrupted stem projects as failed", n),
        Ok(_) => {}
        Err(e) => tracing::warn!("Failed to update the interrupted stem projects: {}", e),
    }

    let icon_style = settings
        .get("app_icon_style")
        .cloned()
        .unwrap_or_else(|| "lineout".to_string());

    let active_search_provider = settings
        .get(crate::commands::integrations::SEARCH_ACTIVE_PROVIDER_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| providers::DEFAULT_PROVIDER_ID.to_string());
    if let Ok(resource_dir) = app.path().resource_dir() {
        crate::setup::set_app_resource_dir(resource_dir);
    }
    crate::setup::set_app_data_dir(data_dir.clone());

    let youtube_innertube = Arc::new(providers::youtube::innertube::InnerTubeClient::new());
    let providers_registry =
        crate::commands::integrations::search::build_provider_registry_with_innertube(
            &settings,
            &data_dir,
            Some(Arc::clone(&youtube_innertube)),
        );
    let enabled_search_providers =
        crate::commands::integrations::resolve_enabled_providers(&settings, &providers_registry);
    let active_search_provider = crate::commands::integrations::pick_effective_active_provider(
        &active_search_provider,
        &enabled_search_providers,
    );

    let app_state = build_app_state(
        rt.clone(),
        engine.clone(),
        db,
        &cache_dir,
        mpris,
        &settings,
        restored_radio,
        &icon_style,
        providers_registry,
        active_search_provider,
        enabled_search_providers,
        data_dir.clone(),
        youtube_innertube,
    );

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
    let _ = app_state.provider_events.set(app.handle().clone());
    app.manage(app_state.clone());
    spawn_startup_tasks(&rt, app.handle().clone(), &app_state, data_dir, icon_style);
    setup_tray_and_window_events(app)?;
    crate::setup::configure_linux_webview(app);

    info!(
        "app_init finished in {} ms ({} ms since launch)",
        init_started.elapsed().as_millis(),
        launch_started.elapsed().as_millis()
    );

    Ok(())
}
