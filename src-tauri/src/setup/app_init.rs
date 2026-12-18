//! Initialisation of app state, the SQLite database, integration clients, the session and initial playback.

use crate::commands::devices::AUDIO_OUTPUT_SETTING;
use crate::commands::library::TagRefreshState;
use crate::commands::library_refresh::LibraryJobState;
use crate::commands::playback::{
    enqueue_and_play_files, extract_audio_paths_from_args, resolve_or_extract_sample_track,
    ActiveRadioContext, DiscordCoverCache, HostPlaybackBridge, MprisVolumeCoalescer,
    RadioRuntimeState,
};
use crate::commands::queue::QueueSaver;
use crate::commands::system_icons::{normalize_icon_style, update_system_icons};
use crate::commands::waveform::WaveformCacheState;
use crate::setup::background_covers::CoverSyncState;
pub use crate::setup::session::{
    is_demo_session_state, is_radio_session_state, restore_radio_session_item, SavedRadioStation,
    SavedSessionState, SessionSaver, DEFAULT_SAMPLE_ITEM_ID,
};
use crate::setup::sound_analysis::{SoundAnalysis, SOUND_ANALYSIS_SETTING};
use crate::setup::tray::setup_tray_and_window_events;
use crate::AppState;
use audio_engine::AudioEngine;
use domain::queue::{PlaybackQueue, QueueItem};
use domain::{ParametricEqState, PlaybackState};
use downloads::DownloadManager;
use dsp_api::{DspEngine, DspParams};
use library::LibraryScanner;
use metadata::autoeq::AutoEqCatalogClient;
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
/// Backend setting that enables/disables OS desktop notifications on track playback (default on).
pub const DESKTOP_NOTIFICATIONS_SETTING: &str = "desktop_notifications_enabled";
/// Append similar library tracks when the queue runs out (on unless set to "false").
pub const AUTOPLAY_SETTING: &str = "autoplay_enabled";

/// Backend setting that enables/disables restoring the previous playback session on startup.
pub const RESTORE_SESSION_SETTING: &str = "restore_session_on_startup";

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
    let db_path = data_dir.join("auralune_library.db");
    let cache_dir = data_dir.join("cache");
    crate::media_protocol::init_app_data_dir(data_dir.clone());
    crate::media_cache::init_thumbnail_cache_dir(cache_dir.join("thumbs"));
    record_screen_size(app);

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

    // An unplugged device stays the choice; the engine plays through the default meanwhile.
    if let Some(device) = settings.get(AUDIO_OUTPUT_SETTING).filter(|d| !d.is_empty()) {
        if let Err(e) = engine.set_output_device(Some(device.clone())) {
            tracing::warn!("Failed to restore the output device: {e}");
        }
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
    db: &Database,
    mpris: &Option<Arc<desktop_integration::MprisController>>,
    queue_item: &QueueItem,
    duration_ms: u64,
    radio_cover: Option<&str>,
) {
    let Some(ref m) = mpris else {
        return;
    };
    let m_clone = m.clone();
    let initial_art = radio_cover
        .map(str::trim)
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        .map(str::to_string);
    let uri = queue_item.uri.clone();
    let track_id = queue_item.track_id;
    let db_cover_path = if initial_art.is_none() {
        track_id.and_then(|tid| {
            let aid = rt
                .block_on(db.get_track_by_id(tid))
                .ok()
                .flatten()
                .and_then(|t| t.album_id)?;
            rt.block_on(db.get_album_by_id(aid))
                .ok()
                .flatten()
                .and_then(|a| a.cover_path)
        })
    } else {
        None
    };

    let track_info = desktop_integration::MprisTrackInfo {
        title: queue_item.title.clone(),
        artist: queue_item.artist.clone(),
        album: queue_item.album.clone().unwrap_or_default(),
        duration_ms,
        art_url: initial_art.clone(),
    };

    rt.spawn(async move {
        let resolved_art = if initial_art.is_some() {
            initial_art
        } else {
            crate::media_cache::run_thumbnail_job(move || {
                if let Some(cover_p) = db_cover_path {
                    if let Some(thumb) = crate::media_cache::thumbnail_file(
                        Path::new(&cover_p),
                        crate::media_protocol::LARGE_COVER_SIZE,
                    ) {
                        return Some(audio_engine::uri::media_uri(&thumb.to_string_lossy()));
                    }
                }
                if !uri.starts_with("http://")
                    && !uri.starts_with("https://")
                    && !uri.starts_with("auralune-provider://")
                {
                    let local = audio_engine::uri::local_path(&uri);
                    if let Some(thumb) = crate::media_cache::thumbnail_for_audio(
                        &local,
                        crate::media_protocol::LARGE_COVER_SIZE,
                    ) {
                        return Some(audio_engine::uri::media_uri(&thumb.to_string_lossy()));
                    }
                }
                None
            })
            .await
            .ok()
            .flatten()
        };

        m_clone
            .update_track(desktop_integration::MprisTrackInfo {
                art_url: resolved_art,
                ..track_info
            })
            .await;
        m_clone.update_playback_status(PlaybackState::Paused).await;
    });
}

/// Where a restored session resumes: the saved position, kept a margin short of the end of the
/// track so a stale or oversized position cannot end it at once. `None` starts from the beginning.
pub fn resume_position_ms(session: &SavedSessionState, item: &QueueItem) -> Option<u64> {
    let position = session.position_ms.filter(|&p| p > 0)?;
    let duration = session
        .duration_ms
        .filter(|&d| d > 0)
        .unwrap_or(item.duration_ms);
    Some(domain::bookmark::clamp_resume_position_ms(
        position, duration,
    ))
    .filter(|&p| p > 0)
}

/// Restores saved queue cursor and session state on startup (or leaves active session empty when
/// `restore_session_on_startup == "false"`). Public for integration tests.
#[allow(clippy::too_many_arguments)]
pub fn restore_startup_state(
    rt: &tokio::runtime::Runtime,
    db: &Database,
    engine: &AudioEngine,
    data_dir: &Path,
    settings: &HashMap<String, String>,
    saved_queue: Option<PlaybackQueue>,
    saved_volume: Option<f64>,
    mpris: &Option<Arc<desktop_integration::MprisController>>,
) -> Option<ActiveRadioContext> {
    let should_restore_session =
        settings.get(RESTORE_SESSION_SETTING).map(String::as_str) != Some("false");

    if let Some(q) = saved_queue {
        let start_idx = if should_restore_session {
            q.current_index
        } else {
            None
        };
        engine.restore_queue(q.items, start_idx);
        engine.set_loop_mode(q.loop_mode);
        engine.set_shuffle(q.shuffle);
        if should_restore_session && start_idx.is_none() {
            engine.restore_vacated_slot(q.vacated_slot);
        }
        if should_restore_session {
            engine.restore_cleared_by_user(q.cleared_by_user);
        }
    }

    restore_playback_session_inner(
        rt,
        db,
        engine,
        data_dir,
        settings,
        saved_volume,
        mpris,
        should_restore_session,
    )
}

#[allow(clippy::too_many_arguments)]
fn restore_playback_session_inner(
    rt: &tokio::runtime::Runtime,
    db: &Database,
    engine: &AudioEngine,
    data_dir: &Path,
    settings: &HashMap<String, String>,
    saved_volume: Option<f64>,
    mpris: &Option<Arc<desktop_integration::MprisController>>,
    should_restore_session: bool,
) -> Option<ActiveRadioContext> {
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
                            let radio_art = radio_ctx
                                .default_discord_cover_url
                                .as_deref()
                                .or(radio_ctx.default_cover_url.as_deref())
                                .map(str::to_string);
                            restored_radio = Some(radio_ctx);
                            push_paused_mpris(rt, db, mpris, &queue_item, 0, radio_art.as_deref());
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
                                    id: session
                                        .queue_item_id
                                        .clone()
                                        .filter(|id| !id.is_empty())
                                        .unwrap_or_else(|| format!("track-{}", t.id)),
                                    track_id: Some(t.id),
                                    uri: uri.clone(),
                                    title: t.title.clone(),
                                    artist: t.artist.clone(),
                                    album: album_title,
                                    duration_ms: t.duration_ms.max(0) as u64,
                                }
                            } else {
                                QueueItem {
                                    id: session
                                        .queue_item_id
                                        .clone()
                                        .filter(|id| !id.is_empty())
                                        .unwrap_or_else(|| {
                                            crate::commands::queue::new_queue_item_id(
                                                "restored-session",
                                            )
                                        }),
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

                            // Reconcile queue index if `queue_item_id` identifies an exact duplicate row.
                            if let Some(ref target_qid) = session.queue_item_id {
                                let matched_idx = engine.with_queue(|q| {
                                    q.items.iter().position(|it| &it.id == target_qid)
                                });
                                if let Some(idx) = matched_idx {
                                    let cur_matches =
                                        engine.with_queue(|q| q.current_index == Some(idx));
                                    if !cur_matches {
                                        let mut q_state = engine.queue();
                                        q_state.select_index(idx);
                                        engine.restore_queue(q_state.items, q_state.current_index);
                                    }
                                }
                            }

                            let is_provider_uri = uri.trim().starts_with("auralune-provider://");
                            let is_demo_session = is_demo_session_state(&session, uri);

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
                                    engine.set_active_item(user_queue_item.clone());
                                    if let Err(e) = engine.load_uri(&first_track.path) {
                                        tracing::warn!(
                                            "Failed to load the user's file into the pipeline: {}",
                                            e
                                        );
                                    } else {
                                        push_paused_mpris(
                                            rt,
                                            db,
                                            mpris,
                                            &user_queue_item,
                                            user_queue_item.duration_ms,
                                            None,
                                        );
                                    }
                                }
                            } else {
                                engine.set_active_item(queue_item.clone());

                                if is_provider_uri {
                                    // Defer network/yt-dlp resolution until the user presses Play so startup never blocks.
                                    if let Some(pos) = resume_position_ms(&session, &queue_item) {
                                        let _ = engine.seek(Duration::from_millis(pos));
                                    }
                                    push_paused_mpris(
                                        rt,
                                        db,
                                        mpris,
                                        &queue_item,
                                        queue_item.duration_ms,
                                        None,
                                    );
                                } else if let Err(e) = engine.load_uri(uri) {
                                    tracing::warn!(
                                        "Failed to load the session file into the pipeline: {}",
                                        e
                                    );
                                } else {
                                    if let Some(pos) = resume_position_ms(&session, &queue_item) {
                                        let _ = engine.seek(Duration::from_millis(pos));
                                    }
                                    push_paused_mpris(
                                        rt,
                                        db,
                                        mpris,
                                        &queue_item,
                                        queue_item.duration_ms,
                                        None,
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Demo track when the library is empty (never replaces an explicitly cleared or disabled startup state,
    // wait: keep the first-run demo experience ONLY when the library has 0 tracks).
    if engine.current_queue_item().is_none() {
        let track_count = rt.block_on(db.count_tracks()).unwrap_or(0);
        if track_count == 0 {
            if let Some(sample) = resolve_or_extract_sample_track(data_dir) {
                info!(
                    "No tracks in the library, loaded the default test track: {} ({})",
                    sample.title, sample.artist
                );
                let queue_item = QueueItem {
                    id: DEFAULT_SAMPLE_ITEM_ID.to_string(),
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
                push_paused_mpris(rt, db, mpris, &queue_item, queue_item.duration_ms, None);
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
    host_bridge: Arc<HostPlaybackBridge>,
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
        let server = Arc::new(desktop_integration::ControlIpcServer::with_bridge(
            engine.clone(),
            host_bridge,
        ));
        server.start(&rt);
        Some(server)
    };

    let radio = Arc::new(Mutex::new(RadioRuntimeState {
        active: restored_radio,
        latest_tag: None,
        latest_cover: None,
    }));
    let queue_saver = QueueSaver::spawn(&rt, engine.clone(), db.clone());
    let session_saver = SessionSaver::spawn(&rt, engine.clone(), db.clone(), radio.clone());

    let sound_profiles = Arc::new(crate::setup::sound_profiles::SoundProfiles::new(
        engine.clone(),
        db.clone(),
    ));

    let scanner = Arc::new(LibraryScanner::new(cache_dir));
    let ytdlp_downloads = Arc::new(crate::commands::ytdlp_downloads::YtDlpDownloadManager::new(
        db.clone(),
        scanner.clone(),
    ));

    AppState {
        engine,
        db,
        sound_profiles,
        queue_saver,
        session_saver,
        scanner,
        rt,
        mpris,
        discord_rpc,
        mb: Arc::new(MusicBrainzClient::new()),
        cover_archive: Arc::new(CoverArtArchiveClient::new(cache_dir)),
        autoeq: Arc::new(AutoEqCatalogClient::new(cache_dir)),
        listenbrainz: Arc::new(ListenBrainzClient::new()),
        lastfm: Arc::new(LastFmClient::new()),
        downloads: Arc::new(DownloadManager::new()),
        latest_spectrum: Arc::new(Mutex::new(vec![0.0f32; 16])),
        radio,
        discord_cover_cache: Arc::new(std::sync::RwLock::new(DiscordCoverCache::default())),
        last_reported_pos_ms: Arc::new(std::sync::atomic::AtomicU64::new(0)),
        last_reported_track_id: Arc::new(Mutex::new(None)),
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
        desktop_notifications_enabled: Arc::new(std::sync::atomic::AtomicBool::new(
            settings
                .get(DESKTOP_NOTIFICATIONS_SETTING)
                .map(|v| v != "false")
                .unwrap_or(true),
        )),
        autoplay_enabled: Arc::new(std::sync::atomic::AtomicBool::new(
            settings
                .get(AUTOPLAY_SETTING)
                .map(|v| v != "false")
                .unwrap_or(true),
        )),
        sound_analysis: Arc::new(SoundAnalysis::new(
            settings
                .get(SOUND_ANALYSIS_SETTING)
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
        ytdlp_downloads,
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
    crate::setup::spawn_sound_profile_watcher(app_handle.clone());
    crate::setup::spawn_library_watcher(app_handle.clone());

    let state_for_tags = app_state.clone();
    let app_handle_for_tags = app_handle.clone();
    rt.spawn(async move {
        crate::commands::library::run_startup_tag_refresh(&state_for_tags, &app_handle_for_tags)
            .await;
    });

    let state_for_tools = app_state.clone();
    let tools_data_dir = data_dir.clone();
    rt.spawn(async move {
        let dir = tools_data_dir.clone();
        let _ =
            tokio::task::spawn_blocking(move || crate::commands::tools::refresh_tools_sync(&dir))
                .await;
        let _ = crate::commands::integrations::search::reload_registry_from_db(
            &state_for_tools,
            &tools_data_dir,
        )
        .await;
    });
    crate::commands::tools::spawn_tools_auto_update(
        app_state.clone(),
        app_handle.clone(),
        data_dir.clone(),
    );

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
    engine.set_defer_remote_eos(true);

    // Load saved queue state + settings before reconciling session restore.
    let saved_queue = rt
        .block_on(async { db.load_queue_state().await })
        .ok()
        .flatten();
    if let Some(ref q) = saved_queue {
        info!("Loaded the saved queue state ({} tracks)", q.items.len());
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
    let host_bridge = Arc::new(HostPlaybackBridge::new(engine.clone()));
    let mpris = rt.block_on(async {
        match desktop_integration::MprisController::start_with_bridge(
            engine.clone(),
            host_bridge.clone(),
        )
        .await
        {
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
    let restored_radio = restore_startup_state(
        &rt,
        &db,
        &engine,
        &data_dir,
        &settings,
        saved_queue,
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
        host_bridge.clone(),
        &settings,
        restored_radio,
        &icon_style,
        providers_registry,
        active_search_provider,
        enabled_search_providers,
        data_dir.clone(),
        youtube_innertube,
    );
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
        .start(app_state.db.clone(), rt.handle().clone());
    let _ = app_state.provider_events.set(app.handle().clone());
    app_state
        .ytdlp_downloads
        .set_app_handle(app.handle().clone());
    app.manage(app_state.clone());
    app.manage(domain::window::MiniPlayerMemory::default());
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
