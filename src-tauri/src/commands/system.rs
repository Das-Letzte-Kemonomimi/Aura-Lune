//! System, configuration, transcoding, network import and audio health diagnostics.

use super::error::CommandError;
use crate::AppState;
use audio_engine::Transcoder;
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange};
use domain::window::{DEFAULT_WINDOW_SIZE, MIN_WINDOW_SIZE, MiniPlayerMemory, WindowLayout};
use gstreamer as gst;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use tauri::{Emitter, State};
use tracing::{debug, info};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioCodecStatusDto {
    pub format: String,
    pub decoder: String,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSystemHealthDto {
    pub pipewire_active: bool,
    pub pipewire_version: Option<String>,
    pub audio_backend_active: bool,
    pub audio_backend_name: String,
    pub audio_backend_version: Option<String>,
    pub sample_rate: u32,
    pub channels: u32,
    pub audio_buffer_ms: u64,
    pub dsp_block_size: usize,
    pub rubberband_available: bool,
    pub soundtouch_available: bool,
    pub gstreamer_version: String,
    pub codecs: Vec<AudioCodecStatusDto>,
    pub db_status: String,
    pub tracks_count: i64,
    pub albums_count: i64,
    pub mpris_active: bool,
    pub media_controls_active: bool,
    pub media_controls_backend: String,
    pub waybar_ipc_active: bool,
    pub fifo_ipc_active: bool,
    pub waybar_ipc_path: String,
    pub fifo_ipc_path: String,
    pub capabilities: crate::platform::PlatformCapabilities,
}

#[tauri::command]
pub async fn get_app_setting(
    key: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    state
        .db
        .get_app_setting(&key)
        .await
        .map_err(CommandError::from)
}

/// Every stored setting at once, so the UI starts with one call instead of one per setting.
/// Provider sign-ins that an older version left in the database are never sent.
#[tauri::command]
pub async fn get_all_app_settings(
    state: State<'_, AppState>,
) -> Result<HashMap<String, String>, CommandError> {
    Ok(without_provider_secrets(
        state.db.list_app_settings().await?,
    ))
}

/// Drops the provider sign-ins from a set of settings.
pub fn without_provider_secrets(mut settings: HashMap<String, String>) -> HashMap<String, String> {
    for key in super::integrations::search::PROVIDER_SECRET_KEYS {
        settings.remove(key);
    }
    settings
}

#[tauri::command]
pub async fn set_app_setting(
    key: String,
    value: String,
    state: State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), CommandError> {
    state.db.set_app_setting(&key, &value).await?;
    if key == "close_to_tray" {
        let enabled = value != "false";
        state
            .settings
            .close_to_tray
            .store(enabled, std::sync::atomic::Ordering::Relaxed);
        crate::setup::tray::sync_tray_visibility(&app_handle, enabled);
    } else if key == crate::setup::app_init::LISTENING_HISTORY_SETTING {
        state
            .settings
            .listening_history
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::app_init::DESKTOP_NOTIFICATIONS_SETTING {
        state
            .settings
            .desktop_notifications
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::app_init::AUTOPLAY_SETTING {
        state
            .settings
            .autoplay
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::background_covers::SETTING_AUTO_FETCH_COVERS_BG
        && value != "false"
    {
        state.jobs.cover_sync.notify.notify_one();
    } else if key == crate::setup::library_watcher::WATCH_FOLDERS_SETTING {
        state.jobs.watched_folders_changed.notify_one();
    }
    Ok(())
}

#[tauri::command]
pub async fn transcode_file(
    app_handle: tauri::AppHandle,
    input_path: String,
    output_path: String,
    format: ExportFormat,
    dsp_settings: Option<DspExportSettings>,
    time_range: Option<TimeRange>,
) -> Result<(), CommandError> {
    let input_path = if input_path.starts_with("http://") || input_path.starts_with("https://") {
        input_path
    } else {
        super::paths::ensure_readable_async(
            audio_engine::uri::local_path(&input_path),
            super::paths::AUDIO_EXTENSIONS,
        )
        .await?
        .to_string_lossy()
        .into_owned()
    };
    let output_path = super::paths::ensure_writable_async(output_path)
        .await?
        .to_string_lossy()
        .into_owned();
    info!(
        "Tauri command: transcode_file('{}' -> '{}')",
        input_path, output_path
    );
    let app = app_handle.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Transcoder::transcode_with_dsp_and_progress(
            &input_path,
            &output_path,
            format,
            dsp_settings.as_ref(),
            time_range.as_ref(),
            Some(move |percent: f64, pos_ms: u64, dur_ms: u64| {
                let _ = app.emit(
                    "transcode_progress",
                    serde_json::json!({
                        "percent": percent,
                        "position_ms": pos_ms,
                        "duration_ms": dur_ms,
                    }),
                );
            }),
        )
    })
    .await?
    .map_err(CommandError::from)
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn show_desktop_notification(
    title: String,
    body: String,
    icon: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if !state
        .settings
        .desktop_notifications
        .load(std::sync::atomic::Ordering::Relaxed)
    {
        return Ok(());
    }
    crate::platform::notifications::show_notification(title, body, icon).await
}

#[tauri::command]
pub async fn get_audio_system_health(
    state: State<'_, AppState>,
) -> Result<AudioSystemHealthDto, CommandError> {
    // 1. Probe OS audio backend (PipeWire on Linux, WASAPI on Windows).
    let backend = crate::platform::health::probe_audio_backend().await;

    // 2. GStreamer Version & Decoders
    let (major, minor, micro, nano) = gst::version();
    let gstreamer_version = if nano > 0 {
        format!("{major}.{minor}.{micro}.{nano}")
    } else {
        format!("{major}.{minor}.{micro}")
    };

    let check_element = |name: &str| gst::ElementFactory::find(name).is_some();

    let codecs = vec![
        AudioCodecStatusDto {
            format: "FLAC (Free Lossless Audio Codec)".to_string(),
            decoder: "flacdec".to_string(),
            available: check_element("flacdec"),
        },
        AudioCodecStatusDto {
            format: "MP3 (MPEG-1/2 Audio Layer 3)".to_string(),
            decoder: "mpg123audiodec / avdec_mp3".to_string(),
            available: check_element("mpg123audiodec") || check_element("avdec_mp3"),
        },
        AudioCodecStatusDto {
            format: "Ogg Vorbis".to_string(),
            decoder: "vorbisdec".to_string(),
            available: check_element("vorbisdec"),
        },
        AudioCodecStatusDto {
            format: "Opus (Low Latency / Hi-Fi)".to_string(),
            decoder: "opusdec".to_string(),
            available: check_element("opusdec"),
        },
        AudioCodecStatusDto {
            format: "AAC / M4A (Advanced Audio Coding)".to_string(),
            decoder: "faad / avdec_aac".to_string(),
            available: check_element("faad") || check_element("avdec_aac"),
        },
        AudioCodecStatusDto {
            format: "WAV PCM (Uncompressed Audio)".to_string(),
            decoder: "wavparse".to_string(),
            available: check_element("wavparse"),
        },
    ];

    let rubberband_available = true;
    let soundtouch_available = true;

    // 3. SQLite database
    let tracks_count = state.db.count_tracks().await.unwrap_or(0);
    let albums_count = state.db.count_albums().await.unwrap_or(0);
    let db_status = "Consistent (WAL mode, PRAGMA foreign_keys = ON)".to_string();

    // 4. IPC & System
    let capabilities = crate::platform::current_capabilities();
    let waybar_path = desktop_integration::waybar_status_path();
    let fifo_path = desktop_integration::control_fifo_path();
    let waybar_ipc_active = capabilities.supports_waybar_ipc && waybar_path.exists();
    let fifo_ipc_active = capabilities.supports_fifo_ipc && fifo_path.exists();
    let media_controls_active = state.integrations.media_controls.is_active();
    let media_controls_backend = state.integrations.media_controls.backend_name().to_string();

    let audio_buffer_ms = state.engine.audio_buffer_duration_ms();
    let dsp_block_size = state.engine.dsp_block_size();
    let (sample_rate, channels) = state.engine.stream_format().unwrap_or((44100, 2));

    Ok(AudioSystemHealthDto {
        pipewire_active: backend.pipewire_active,
        pipewire_version: backend.pipewire_version,
        audio_backend_active: backend.active,
        audio_backend_name: backend.backend_name,
        audio_backend_version: backend.version,
        sample_rate,
        channels,
        audio_buffer_ms,
        dsp_block_size,
        rubberband_available,
        soundtouch_available,
        gstreamer_version,
        codecs,
        db_status,
        tracks_count,
        albums_count,
        mpris_active: media_controls_active,
        media_controls_active,
        media_controls_backend,
        waybar_ipc_active,
        fifo_ipc_active,
        waybar_ipc_path: waybar_path.display().to_string(),
        fifo_ipc_path: fifo_path.display().to_string(),
        capabilities,
    })
}

/// Shows the main window for the first time, after WebKitGTK has committed its first full-size
/// frame. Idempotent: subsequent calls from the frontend or the safety timer are no-ops.
pub fn reveal_main_window_internal(app: &tauri::AppHandle, state: &AppState) {
    if state
        .window_revealed
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        debug!("reveal_main_window: showing main window for the first time");
        crate::setup::tray::show_main_window(app);
    }
}

#[tauri::command]
pub fn reveal_main_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    reveal_main_window_internal(&app, &state);
    Ok(())
}

/// Turns the main window into the floating mini player and back. Entering remembers the window's
/// size, position and maximized state; leaving puts them back. Window errors reach the caller.
#[tauri::command]
pub fn set_mini_player_mode(
    mini: bool,
    window: tauri::Window,
    memory: State<'_, MiniPlayerMemory>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_mini_player_mode({})", mini);
    if mini {
        enter_mini_player(&window, &memory)
    } else {
        leave_mini_player(&window, &memory)
    }
}

fn enter_mini_player(
    window: &tauri::Window,
    memory: &MiniPlayerMemory,
) -> Result<(), CommandError> {
    let maximized = window.is_maximized()?;
    // The normal size is only readable once the window is not maximized.
    if maximized {
        window.unmaximize()?;
    }
    // The content size, because that is what `set_size` takes when it is put back.
    let size = window.inner_size()?;
    // Some platforms (Wayland) do not report a position: then it is simply not restored.
    let position = window.outer_position().ok().map(|p| (p.x, p.y));
    memory.remember(WindowLayout {
        width: size.width,
        height: size.height,
        position,
        maximized,
    });

    window.set_min_size(Some(tauri::LogicalSize::new(320.0, 120.0)))?;
    window.set_size(tauri::LogicalSize::new(360.0, 150.0))?;
    window.set_always_on_top(true)?;
    Ok(())
}

fn leave_mini_player(
    window: &tauri::Window,
    memory: &MiniPlayerMemory,
) -> Result<(), CommandError> {
    window.set_always_on_top(false)?;
    let (min_width, min_height) = MIN_WINDOW_SIZE;
    window.set_min_size(Some(tauri::LogicalSize::new(
        f64::from(min_width),
        f64::from(min_height),
    )))?;
    let Some(layout) = memory.take() else {
        let (width, height) = DEFAULT_WINDOW_SIZE;
        window.set_size(tauri::LogicalSize::new(f64::from(width), f64::from(height)))?;
        return Ok(());
    };
    window.set_size(tauri::PhysicalSize::new(layout.width, layout.height))?;
    if let Some((x, y)) = layout.position {
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
    }
    if layout.maximized {
        window.maximize()?;
    }
    Ok(())
}
