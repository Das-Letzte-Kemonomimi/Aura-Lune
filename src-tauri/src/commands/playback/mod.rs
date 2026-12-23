mod desktop_sync;
mod radio;
mod radio_covers;
mod status;

pub use desktop_sync::*;
pub use radio::*;
pub use radio_covers::*;
pub use status::*;

use super::error::CommandError;
use crate::commands::queue::persist_queue_state;
use crate::AppState;
use domain::bit_perfect::ProcessingStage;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::ReplayGainConfig;
use domain::PlaybackState;
use dsp_api::{DspCapabilities, DspEngine};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State};
use tracing::info;

const MPRIS_VOLUME_INTERVAL: Duration = Duration::from_millis(100);
pub(super) const PLAYBACK_STATION_FALLBACK: &str = "Internet Radio";

/// Active internet radio stream context for artwork resolution and race-free updates.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ActiveRadioContext {
    pub stream_id: u64,
    pub tag_seq: u64,
    pub station_id: String,
    pub station_name: String,
    pub stream_url: String,
    pub default_cover_url: Option<String>,
    pub default_discord_cover_url: Option<String>,
}

/// Combined runtime state for live internet radio streams (single lock for atomic transitions).
#[derive(Debug, Clone, Default)]
pub struct RadioRuntimeState {
    pub active: Option<ActiveRadioContext>,
    pub latest_tag: Option<String>,
    pub latest_cover: Option<(u64, String)>,
}

/// Clears live stream radio state (stream context, ICY tag, and resolved online cover).
pub fn clear_radio_state(state: &AppState) {
    if let Ok(mut radio) = state.radio.lock() {
        if radio.active.is_some() || radio.latest_tag.is_some() || radio.latest_cover.is_some() {
            *radio = RadioRuntimeState::default();
        }
    }
}

/// Coalesces rapid volume changes (slider drags) to at most 10 Hz for MPRIS `PropertiesChanged`.
#[derive(Default)]
pub struct MprisVolumeCoalescer {
    pending_bits: AtomicU64,
    scheduled: AtomicBool,
    last_sent: Mutex<Option<Instant>>,
}

impl MprisVolumeCoalescer {
    pub fn schedule_update(
        self: &Arc<Self>,
        controls: &Arc<dyn desktop_integration::MediaControls>,
        rt: &tokio::runtime::Runtime,
        volume: f64,
    ) {
        if !controls.is_active() {
            return;
        }
        self.pending_bits.store(volume.to_bits(), Ordering::SeqCst);
        if self
            .scheduled
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let this = Arc::clone(self);
        let m = Arc::clone(controls);
        rt.spawn(async move {
            loop {
                let wait = {
                    let guard = this
                        .last_sent
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    guard
                        .map(|t| MPRIS_VOLUME_INTERVAL.saturating_sub(t.elapsed()))
                        .unwrap_or(Duration::ZERO)
                };
                if !wait.is_zero() {
                    tokio::time::sleep(wait).await;
                }
                this.scheduled.store(false, Ordering::SeqCst);
                let vol = f64::from_bits(this.pending_bits.load(Ordering::SeqCst));
                {
                    let mut guard = this
                        .last_sent
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    *guard = Some(Instant::now());
                }
                m.update_volume(vol);
                if !this.scheduled.load(Ordering::SeqCst) {
                    break;
                }
            }
        });
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlaybackStatusDto {
    pub state: PlaybackState,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    pub volume: f64,
    pub pitch_semitones: f64,
    pub tempo_ratio: f64,
    pub rate_ratio: f64,
    pub engine: DspEngine,
    pub capabilities: DspCapabilities,
    pub loop_mode: LoopMode,
    pub shuffle: bool,
    pub stop_after_current: bool,
    pub current_index: Option<usize>,
    pub shuffle_cursor: usize,
    pub queue_items_revision: u64,
    pub current_track: Option<QueueItem>,
    pub equalizer_enabled: bool,
    pub equalizer_bands: [f64; 10],
    pub parametric_eq_enabled: bool,
    pub compressor_enabled: bool,
    pub saturator_enabled: bool,
    pub limiter_enabled: bool,
    /// A sample above 0 dBFS was seen since the last `reset_clip_indicator`.
    pub clip_detected: bool,
    pub spectrum: Vec<f32>,
    pub replaygain_config: ReplayGainConfig,
    pub replaygain_status: (f64, f64, bool),
    pub live_stream_title: Option<String>,
    pub live_stream_cover_url: Option<String>,
    pub provider_cover_url: Option<String>,
    pub is_stems_active: bool,
    pub active_stem_project_id: Option<i64>,
    #[serde(default)]
    pub is_loading: bool,
    /// Stages that currently change samples, in signal-chain order. Empty means bit-perfect.
    #[serde(default)]
    pub processing_stages: Vec<ProcessingStage>,
}

impl PlaybackStatusDto {
    /// Whether two statuses differ at most in the fields that move while a track plays
    /// (`position_ms` and `spectrum`). Lists every field, so a new one has to be sorted here.
    pub fn same_except_live(&self, other: &Self) -> bool {
        let Self {
            position_ms: _,
            spectrum: _,
            state,
            duration_ms,
            volume,
            pitch_semitones,
            tempo_ratio,
            rate_ratio,
            engine,
            capabilities,
            loop_mode,
            shuffle,
            stop_after_current,
            current_index,
            shuffle_cursor,
            queue_items_revision,
            current_track,
            equalizer_enabled,
            equalizer_bands,
            parametric_eq_enabled,
            compressor_enabled,
            saturator_enabled,
            limiter_enabled,
            clip_detected,
            replaygain_config,
            replaygain_status,
            live_stream_title,
            live_stream_cover_url,
            provider_cover_url,
            is_stems_active,
            active_stem_project_id,
            is_loading,
            processing_stages,
        } = self;
        *state == other.state
            && *duration_ms == other.duration_ms
            && *volume == other.volume
            && *pitch_semitones == other.pitch_semitones
            && *tempo_ratio == other.tempo_ratio
            && *rate_ratio == other.rate_ratio
            && *engine == other.engine
            && *capabilities == other.capabilities
            && *loop_mode == other.loop_mode
            && *shuffle == other.shuffle
            && *stop_after_current == other.stop_after_current
            && *current_index == other.current_index
            && *shuffle_cursor == other.shuffle_cursor
            && *queue_items_revision == other.queue_items_revision
            && *current_track == other.current_track
            && *equalizer_enabled == other.equalizer_enabled
            && *equalizer_bands == other.equalizer_bands
            && *parametric_eq_enabled == other.parametric_eq_enabled
            && *compressor_enabled == other.compressor_enabled
            && *saturator_enabled == other.saturator_enabled
            && *limiter_enabled == other.limiter_enabled
            && *clip_detected == other.clip_detected
            && *replaygain_config == other.replaygain_config
            && *replaygain_status == other.replaygain_status
            && *live_stream_title == other.live_stream_title
            && *live_stream_cover_url == other.live_stream_cover_url
            && *provider_cover_url == other.provider_cover_url
            && *is_stems_active == other.is_stems_active
            && *active_stem_project_id == other.active_stem_project_id
            && *is_loading == other.is_loading
            && *processing_stages == other.processing_stages
    }
}

/// The small event sent on every tick in between two full statuses.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlaybackProgressDto<'a> {
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    /// Only when it changed since the previous event.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spectrum: Option<&'a [f32]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleTrackDto {
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub genre: Option<String>,
}

pub fn resolve_or_extract_sample_track(data_dir: &Path) -> Option<SampleTrackDto> {
    let mut candidates = vec![
        data_dir.join("sample").join("Skrzydła Białe.flac"),
        PathBuf::from("tests/fixtures/Skrzydła Białe.flac"),
    ];
    for sys_path in crate::platform::paths::system_sample_track_paths() {
        candidates.push(PathBuf::from(sys_path));
    }

    for candidate in &candidates {
        if candidate.exists() && candidate.is_file() {
            let path_str = domain::paths::strip_verbatim_prefix(
                candidate
                    .canonicalize()
                    .unwrap_or_else(|_| candidate.clone()),
            )
            .to_string_lossy()
            .to_string();
            return Some(SampleTrackDto {
                path: path_str,
                title: "Skrzydła Białe".to_string(),
                artist: "Das Letzte Kemonomimi".to_string(),
                album: Some("Skrzydła Białe".to_string()),
                duration_ms: 56820,
                genre: Some("Folk-Rock".to_string()),
            });
        }
    }

    static EMBEDDED_SAMPLE: &[u8] = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tests/fixtures/Skrzydła Białe.flac"
    ));
    let target_path = data_dir.join("sample").join("Skrzydła Białe.flac");
    if let Some(parent) = target_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if std::fs::write(&target_path, EMBEDDED_SAMPLE).is_ok() {
        let path_str = domain::paths::strip_verbatim_prefix(
            target_path
                .canonicalize()
                .unwrap_or_else(|_| target_path.clone()),
        )
        .to_string_lossy()
        .to_string();
        Some(SampleTrackDto {
            path: path_str,
            title: "Skrzydła Białe".to_string(),
            artist: "Das Letzte Kemonomimi".to_string(),
            album: Some("Skrzydła Białe".to_string()),
            duration_ms: 56820,
            genre: Some("Folk-Rock".to_string()),
        })
    } else {
        None
    }
}

pub fn normalize_path_or_url(input: &str, cwd: Option<&str>) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.starts_with("file://") {
        if let Ok(parsed) = url::Url::parse(trimmed) {
            if let Ok(path) = parsed.to_file_path() {
                if path.exists() {
                    return Some(path.to_string_lossy().to_string());
                }
            }
        }
        let stripped = domain::paths::strip_file_uri_str(trimmed);
        let p = Path::new(stripped.as_ref());
        if p.exists() {
            return Some(p.to_string_lossy().to_string());
        }
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some(trimmed.to_string());
    }

    let p = Path::new(trimmed);
    if p.is_file() {
        if let Ok(canonical) = p.canonicalize() {
            return Some(
                domain::paths::strip_verbatim_prefix(canonical)
                    .to_string_lossy()
                    .to_string(),
            );
        }
        return Some(trimmed.to_string());
    }

    if let Some(c) = cwd {
        let joined = Path::new(c).join(trimmed);
        if joined.is_file() {
            if let Ok(canonical) = joined.canonicalize() {
                return Some(
                    domain::paths::strip_verbatim_prefix(canonical)
                        .to_string_lossy()
                        .to_string(),
                );
            }
            return Some(joined.to_string_lossy().to_string());
        }
    }

    None
}

pub fn is_supported_audio(path: &str) -> bool {
    let p = Path::new(path);
    domain::paths::has_allowed_extension(p, domain::paths::AUDIO_EXTENSIONS)
        || domain::paths::has_allowed_extension(p, domain::paths::PLAYBACK_DROP_EXTENSIONS)
}

pub fn extract_audio_paths_from_args(args: &[String], cwd: Option<&str>) -> Vec<String> {
    let mut results = Vec::new();
    for arg in args.iter().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        if let Some(valid_path) = normalize_path_or_url(arg, cwd) {
            if is_supported_audio(&valid_path)
                || valid_path.starts_with("http://")
                || valid_path.starts_with("https://")
            {
                results.push(valid_path);
            }
        }
    }
    results
}

pub async fn resolve_queue_item(path: &str, state: &AppState) -> QueueItem {
    let mut track_opt = state
        .db
        .find_track_by_path_or_uri(path)
        .await
        .ok()
        .flatten();
    if track_opt.is_none() {
        if let Ok(canonical) = Path::new(path).canonicalize() {
            let canon_str = domain::paths::strip_verbatim_prefix(canonical)
                .to_string_lossy()
                .to_string();
            track_opt = state
                .db
                .find_track_by_path_or_uri(&canon_str)
                .await
                .ok()
                .flatten();
        }
    }

    if let Some(tr) = track_opt {
        // A fresh id per call: the same file can be queued again.
        let item = state.db.queue_item_for_track(&tr).await;
        return QueueItem {
            id: crate::commands::queue::new_queue_item_id(&format!("track-{}", tr.id)),
            ..item
        };
    }

    let fallback_stem = Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Unknown Track".to_string());

    // Reading tags (lofty) is blocking I/O, so off the Tokio threads.
    let owned_path = path.to_string();
    let tags = tokio::task::spawn_blocking(move || audio_engine::read_track_metadata(&owned_path))
        .await
        .ok()
        .and_then(Result::ok);

    let (title, artist, album, duration_ms) = if let Some(m) = tags {
        let t = if !m.title.trim().is_empty() {
            m.title
        } else if let Some((_, parsed_title)) = fallback_stem.split_once(" - ") {
            parsed_title.trim().to_string()
        } else {
            fallback_stem.clone()
        };

        let a = if !m.artist.trim().is_empty() {
            m.artist
        } else if let Some((parsed_artist, _)) = fallback_stem.split_once(" - ") {
            parsed_artist.trim().to_string()
        } else {
            "Local File".to_string()
        };

        (t, a, m.album, 0)
    } else if let Some((a, t)) = fallback_stem.split_once(" - ") {
        (t.trim().to_string(), a.trim().to_string(), None, 0)
    } else {
        (fallback_stem, "Local File".to_string(), None, 0)
    };

    QueueItem {
        id: crate::commands::queue::new_queue_item_id("file"),
        track_id: None,
        uri: path.to_string(),
        title,
        artist,
        album,
        duration_ms,
    }
}

pub async fn enqueue_and_play_files(
    files: Vec<String>,
    state: &AppState,
    app_handle: &tauri::AppHandle,
) {
    if files.is_empty() {
        return;
    }

    info!("Processing and playing external files: {files:?}");

    // Ensure opened/dropped local audio files are indexed in the library (with genre tags)
    // so playback history and Recap & Stats track them automatically.
    let local_paths: Vec<PathBuf> = files
        .iter()
        .filter(|f| !f.starts_with("http://") && !f.starts_with("https://"))
        .map(PathBuf::from)
        .collect();
    if !local_paths.is_empty() {
        if let Err(err) = state.scanner.scan_paths(&local_paths, &state.db).await {
            tracing::warn!("Failed to index external files into library: {err}");
        }
    }

    let playback_mode = state
        .db
        .get_app_setting("album_playback_mode")
        .await
        .unwrap_or(None)
        .unwrap_or_else(|| "replace".to_string());

    let mut new_items = Vec::new();
    for f in &files {
        new_items.push(resolve_queue_item(f, state).await);
    }

    clear_radio_state(state);

    let played = if playback_mode == "append" {
        let state_bg = state.clone();
        tokio::task::spawn_blocking(move || {
            match state_bg.engine.append_and_play(new_items, 0, None) {
                Ok(item) => item,
                Err(e) => {
                    tracing::warn!("enqueue_and_play_files append_and_play failed: {e}");
                    None
                }
            }
        })
        .await
        .map_err(|e| tracing::warn!("enqueue_and_play_files failed: {e}"))
        .ok()
        .flatten()
    } else {
        let state_bg = state.clone();
        tokio::task::spawn_blocking(
            move || match state_bg.engine.set_queue(new_items, Some(0)) {
                Ok(item) => item,
                Err(e) => {
                    tracing::warn!("enqueue_and_play_files set_queue failed: {e}");
                    None
                }
            },
        )
        .await
        .map_err(|e| tracing::warn!("enqueue_and_play_files failed: {e}"))
        .ok()
        .flatten()
    };

    if let Some(first) = played {
        sync_mpris_from_queue_item(&first, state);
    } else {
        state
            .integrations
            .media_controls
            .update_playback_status(PlaybackState::Playing);
    }

    persist_queue_state(state);
    state.session_saver.request_save();
    let _ = app_handle.emit("queue_changed", ());
}

/// Plays audio via the audio engine and updates desktop status.
pub fn play_internal(state: &AppState) -> Result<(), CommandError> {
    let was_stopped = state.engine.state() == PlaybackState::Stopped;
    state.engine.play_with_fade(true)?;
    if was_stopped {
        if let Some(ctx) = state
            .radio
            .lock()
            .ok()
            .and_then(|guard| guard.active.clone())
        {
            sync_initial_station_and_spawn_api(state, ctx);
            state.session_saver.request_save();
            return Ok(());
        }
    }
    sync_desktop_playback_state(state, PlaybackState::Playing);
    state.session_saver.request_save();
    Ok(())
}

/// Pauses audio with a gentle fade-out and updates desktop status.
pub fn pause_internal(state: &AppState) -> Result<(), CommandError> {
    state.engine.pause_with_fade(true)?;
    sync_desktop_playback_state(state, PlaybackState::Paused);
    state.session_saver.request_save();
    Ok(())
}

/// Stops playback, clears live radio context, updates desktop status, and persists session state.
pub fn stop_internal(state: &AppState) -> Result<(), CommandError> {
    clear_radio_state(state);
    state.engine.stop()?;
    sync_desktop_playback_state(state, PlaybackState::Stopped);
    state.session_saver.request_save();
    Ok(())
}

/// Seeks to a position in milliseconds with optional crossfade.
pub fn seek_internal(
    state: &AppState,
    position_ms: u64,
    fade: Option<bool>,
) -> Result<(), CommandError> {
    let should_fade = fade.unwrap_or(true);
    state
        .engine
        .seek_with_fade(Duration::from_millis(position_ms), should_fade)?;
    announce_seek(state, position_ms);
    Ok(())
}

/// Jumps to just before the end of the track (trailing silence), keeping the next one gapless.
pub fn skip_to_track_end_internal(state: &AppState, position_ms: u64) -> Result<(), CommandError> {
    let sought = state
        .engine
        .skip_to_track_end(Duration::from_millis(position_ms))?;
    // After a change of track the position belongs to the old one.
    if sought {
        announce_seek(state, position_ms);
    }
    Ok(())
}

/// Tells the desktop integrations and the saved session about a new position.
fn announce_seek(state: &AppState, position_ms: u64) {
    state.integrations.media_controls.emit_seeked(position_ms);

    if let Some(discord) = &state.integrations.discord_rpc {
        discord.update_position(position_ms);
    }

    state.session_saver.request_save();
}

#[tauri::command]
pub async fn load_file(path: String, state: State<'_, AppState>) -> Result<(), CommandError> {
    info!("Tauri command: load_file('{path}')");
    let state_bg = state.inner().clone();
    let path_bg = path.clone();
    tokio::task::spawn_blocking(move || state_bg.engine.load_uri(&path_bg)).await??;

    clear_radio_state(&state);

    let queue_item = if path.starts_with("auralune-provider://") {
        state
            .engine
            .current_item()
            .filter(|it| it.uri == path)
            .or_else(|| {
                state
                    .engine
                    .with_queue(|q| q.items.iter().find(|it| it.uri == path).cloned())
            })
            .unwrap_or_else(|| QueueItem {
                id: crate::commands::queue::new_queue_item_id("provider"),
                track_id: None,
                uri: path.clone(),
                title: path.clone(),
                artist: "Streaming".to_string(),
                album: None,
                duration_ms: 0,
            })
    } else {
        resolve_queue_item(&path, &state).await
    };

    state.engine.set_active_item(queue_item.clone());
    sync_mpris_from_queue_item(&queue_item, &state);
    persist_queue_state(&state);
    state.session_saver.request_save();
    Ok(())
}

#[tauri::command]
pub async fn play(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { play_internal(&state) })
        .await?
}

#[tauri::command]
pub async fn pause(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { pause_internal(&state) })
        .await?
}

#[tauri::command]
pub async fn stop(state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> { stop_internal(&state) })
        .await?
}

#[tauri::command]
pub async fn seek(
    position_ms: u64,
    fade: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        seek_internal(&state, position_ms, fade)
    })
    .await?
}

/// Tells the engine that an A-B loop is set on the current track, so it does not move on to the
/// next one before the loop jumps back.
#[tauri::command]
pub async fn set_section_loop(
    active: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || state.engine.set_section_loop(active)).await?;
    Ok(())
}

#[tauri::command]
pub fn set_volume(
    volume: f64,
    smooth: Option<bool>,
    fade_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let is_smooth = smooth.unwrap_or(false);
    if is_smooth {
        let duration = Duration::from_millis(fade_ms.unwrap_or(90));
        state.engine.set_volume_smooth(volume, duration)?;
    } else {
        state.engine.set_volume(volume)?;
    }
    state.integrations.mpris_volume.schedule_update(
        &state.integrations.media_controls,
        &state.rt,
        volume,
    );
    state.session_saver.request_periodic_save();
    Ok(())
}

/// Enables or disables GStreamer spectrum bus messages based on mounted UI consumers.
#[tauri::command]
pub fn set_spectrum_enabled(enabled: bool, state: State<'_, AppState>) -> Result<(), CommandError> {
    state.engine.set_spectrum_enabled(enabled);
    Ok(())
}

/// Returns the last status computed by the playback ticker (a cheap snapshot copy).
/// Before the first ticker tick, a snapshot is returned without draining the bus.
#[tauri::command]
pub async fn get_status(state: State<'_, AppState>) -> Result<PlaybackStatusDto, CommandError> {
    let cached = state.last_status.read().ok().and_then(|s| s.clone());
    if let Some(cached) = cached {
        return Ok((*cached).clone());
    }
    let state = state.inner().clone();
    Ok(tokio::task::spawn_blocking(move || snapshot_status(&state)).await?)
}

#[tauri::command]
pub async fn get_default_music_dir() -> Result<String, CommandError> {
    tokio::task::spawn_blocking(default_music_dir).await?
}

fn default_music_dir() -> Result<String, CommandError> {
    if let Some(music) = crate::platform::paths::default_music_dir().filter(|p| p.exists()) {
        return Ok(music.to_string_lossy().to_string());
    }
    if let Some(downloads) = crate::platform::paths::default_downloads_dir().filter(|p| p.exists())
    {
        return Ok(downloads.to_string_lossy().to_string());
    }
    if let Some(home) = crate::platform::paths::home_dir() {
        return Ok(home.to_string_lossy().to_string());
    }
    // Never suggest a shared temp directory: the UI falls back to the folder picker instead.
    Err(CommandError::not_found(
        "No home directory is set; choose a music folder manually",
    ))
}

#[tauri::command]
pub async fn get_sample_track(
    app: tauri::AppHandle,
) -> Result<Option<SampleTrackDto>, CommandError> {
    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    Ok(tokio::task::spawn_blocking(move || resolve_or_extract_sample_track(&data_dir)).await?)
}
