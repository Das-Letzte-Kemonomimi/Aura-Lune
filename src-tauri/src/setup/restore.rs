//! Puts the sound settings, the queue and the last session back at startup.
//!
//! Only what the UI shows is restored here. The audio itself is loaded in the background
//! (`startup_tasks`), or by Play when that comes first.

use super::session::{
    DEFAULT_SAMPLE_ITEM_ID, SESSION_SETTING_KEY, SavedSessionState, is_demo_session_state,
    is_radio_session_state, restore_radio_session_item,
};
use crate::commands::devices::AUDIO_OUTPUT_SETTING;
use crate::commands::playback::{ActiveRadioContext, resolve_or_extract_sample_track};
use crate::commands::queue::{find_download, with_downloads};
use audio_engine::AudioEngine;
use desktop_integration::MediaTrackInfo;
use domain::queue::{PlaybackQueue, QueueItem};
use domain::{ParametricEqState, PlaybackState};
use dsp_api::{DspEngine, DspParams};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use storage::{Database, TrackRecord};
use tracing::info;

/// Setting key for the last volume (0.0–1.0); written on quit, read on start-up.
pub const VOLUME_SETTING_KEY: &str = "playback_volume";
/// Backend setting that enables/disables restoring the previous playback session on startup.
pub const RESTORE_SESSION_SETTING: &str = "restore_session_on_startup";

/// Applies the saved sound settings. Returns the saved volume. Public for integration tests.
pub fn apply_startup_audio_settings(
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

    if let Some(json) = settings.get(domain::dynamics::DYNAMICS_SETTING_KEY) {
        restore_dynamics(engine, json);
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
                    target_engine, saved.pitch_semitones, saved.tempo_ratio, saved.rate_ratio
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
        engine.prefer_output_device(Some(device.clone()));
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

fn restore_dynamics(engine: &AudioEngine, json: &str) {
    let saved = match engine.get_dynamics_state().with_saved_json(json) {
        Ok(saved) => saved,
        Err(e) => {
            tracing::warn!("Ignored the unreadable saved dynamics settings: {e}");
            return;
        }
    };
    match engine.set_dynamics_state(&saved) {
        Ok(()) => info!(
            "Restored the saved dynamics (compressor={}, saturator={})",
            saved.compressor.enabled, saved.saturator.enabled
        ),
        Err(e) => tracing::warn!("Failed to restore the dynamics: {e}"),
    }
}

/// What the last session left on screen.
#[derive(Default)]
pub struct RestoredSession {
    pub item: Option<QueueItem>,
    /// Set when `item` is a radio station.
    pub radio: Option<ActiveRadioContext>,
}

/// Restores the saved queue and, unless `restore_session_on_startup == "false"`, the track that
/// was open with its position. Public for integration tests.
pub async fn restore_startup_state(
    db: &Database,
    engine: &AudioEngine,
    settings: &HashMap<String, String>,
    saved_queue: Option<PlaybackQueue>,
    saved_volume: Option<f64>,
) -> RestoredSession {
    let restore_session =
        settings.get(RESTORE_SESSION_SETTING).map(String::as_str) != Some("false");

    if let Some(queue) = saved_queue {
        let start_index = queue.current_index.filter(|_| restore_session);
        engine.restore_queue(with_downloads(db, queue.items).await, start_index);
        engine.set_loop_mode(queue.loop_mode);
        engine.set_shuffle(queue.shuffle);
        if restore_session {
            if start_index.is_none() {
                engine.restore_vacated_slot(queue.vacated_slot);
            }
            engine.restore_cleared_by_user(queue.cleared_by_user);
        }
    }

    if !restore_session {
        return RestoredSession::default();
    }
    let session = settings
        .get(SESSION_SETTING_KEY)
        .and_then(|json| serde_json::from_str::<SavedSessionState>(json).ok());
    match session {
        Some(session) => restore_session_item(db, engine, &session, saved_volume).await,
        None => RestoredSession::default(),
    }
}

async fn restore_session_item(
    db: &Database,
    engine: &AudioEngine,
    session: &SavedSessionState,
    saved_volume: Option<f64>,
) -> RestoredSession {
    // Migration: volume from the saved session only when there is no separate setting yet.
    if let Some(volume) = session.volume.filter(|_| saved_volume.is_none()) {
        let volume = volume.clamp(0.0, 1.0);
        let _ = engine.set_volume(volume);
        info!("Restored the saved session volume: {volume:.2}");
    }

    let Some(uri) = session.uri.as_deref().filter(|uri| !uri.is_empty()) else {
        return RestoredSession::default();
    };
    if is_radio_session_state(session, uri) {
        let (item, radio) = restore_radio_session_item(session, uri);
        engine.set_active_item(item.clone());
        return RestoredSession {
            item: Some(item),
            radio: Some(radio),
        };
    }

    let download = find_download(db, uri).await;
    let uri = download.as_ref().map_or(uri, |item| item.uri.as_str());
    let track = db.get_track_with_album_by_path(uri).await.ok().flatten();
    select_saved_queue_row(engine, session);

    if track.is_none() && is_demo_session_state(session, uri) {
        // The demo track gives way to the listener's own music.
        if let Some((first, album)) = db.first_track_with_album().await.ok().flatten() {
            let path = first.path.clone();
            let item = library_item(format!("track-{}", first.id), path, first, album);
            engine.set_active_item(item.clone());
            return RestoredSession {
                item: Some(item),
                radio: None,
            };
        }
    }

    let item = session_item(session, uri, track);
    engine.set_active_item(item.clone());
    if let Some(position) = resume_position_ms(session, &item) {
        // Nothing is loaded yet: the engine keeps the position for the first Play.
        let _ = engine.seek(Duration::from_millis(position));
    }
    RestoredSession {
        item: Some(item),
        radio: None,
    }
}

/// Moves the queue cursor to the saved row, which tells apart copies of the same track.
fn select_saved_queue_row(engine: &AudioEngine, session: &SavedSessionState) {
    let Some(saved_id) = &session.queue_item_id else {
        return;
    };
    let moved = engine.with_queue(|queue| {
        let row = queue.items.iter().position(|item| &item.id == saved_id)?;
        (queue.current_index != Some(row)).then_some(row)
    });
    if let Some(row) = moved {
        let mut queue = engine.queue();
        queue.select_index(row);
        engine.restore_queue(queue.items, queue.current_index);
    }
}

fn library_item(id: String, uri: String, track: TrackRecord, album: Option<String>) -> QueueItem {
    QueueItem {
        id,
        uri,
        ..track.to_queue_item(album)
    }
}

/// The saved track: as the library knows it, or as the session described it.
fn session_item(
    session: &SavedSessionState,
    uri: &str,
    track: Option<(TrackRecord, Option<String>)>,
) -> QueueItem {
    let saved_id = session.queue_item_id.clone().filter(|id| !id.is_empty());
    if let Some((track, album)) = track {
        let id = saved_id.unwrap_or_else(|| format!("track-{}", track.id));
        return library_item(id, uri.to_string(), track, album);
    }
    let file_name = || {
        Path::new(uri)
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("Restored Track")
            .to_string()
    };
    QueueItem {
        id: saved_id
            .unwrap_or_else(|| crate::commands::queue::new_queue_item_id("restored-session")),
        track_id: session.track_id,
        uri: uri.to_string(),
        title: session.title.clone().unwrap_or_else(file_name),
        artist: session
            .artist
            .clone()
            .unwrap_or_else(|| "Unknown Artist".to_string()),
        album: session.album.clone(),
        duration_ms: session.duration_ms.unwrap_or(0),
    }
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

/// Offers the bundled demo track when nothing is open and the library is empty.
pub(super) async fn offer_demo_track(
    db: &Database,
    engine: &Arc<AudioEngine>,
    data_dir: &Path,
) -> Option<QueueItem> {
    if engine.current_item().is_some() || db.count_tracks().await.unwrap_or(0) > 0 {
        return None;
    }
    let data_dir = data_dir.to_path_buf();
    let sample = tokio::task::spawn_blocking(move || resolve_or_extract_sample_track(&data_dir))
        .await
        .ok()
        .flatten()?;
    // Something may have been opened while the file was written.
    if engine.current_item().is_some() {
        return None;
    }
    info!("No tracks in the library, opened the demo track");
    let item = QueueItem {
        id: DEFAULT_SAMPLE_ITEM_ID.to_string(),
        track_id: None,
        uri: sample.path,
        title: sample.title,
        artist: sample.artist,
        album: sample.album,
        duration_ms: sample.duration_ms,
    };
    engine.set_active_item(item.clone());
    Some(item)
}

/// Shows the restored track, paused at `position_ms`, in the media controls of the system.
pub(super) async fn announce_paused(
    state: &crate::AppState,
    meta_seq: u64,
    item: QueueItem,
    position_ms: u64,
    radio: Option<&ActiveRadioContext>,
) {
    let controls = state.integrations.media_controls.as_ref();
    if !controls.is_active() {
        return;
    }
    let radio_art = radio
        .and_then(|radio| {
            radio
                .default_discord_cover_url
                .as_deref()
                .or(radio.default_cover_url.as_deref())
        })
        .map(str::trim)
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
        .map(str::to_string);
    let art_url = match radio_art {
        Some(url) => Some(url),
        None => local_art(&state.db, &item).await,
    };
    if !state.integrations.is_latest_metadata(meta_seq) {
        return;
    }
    let engine = Arc::clone(&state.engine);
    let item_id = item.id.clone();
    let still_paused = tokio::task::spawn_blocking(move || {
        engine.current_item().map(|now| now.id).as_ref() == Some(&item_id)
            && engine.state() != PlaybackState::Playing
    })
    .await
    .unwrap_or(false);
    if !still_paused || !state.integrations.is_latest_metadata(meta_seq) {
        return;
    }
    controls.update_track(MediaTrackInfo {
        title: item.title,
        artist: item.artist,
        album: item.album.unwrap_or_default(),
        duration_ms: item.duration_ms,
        art_url,
    });
    controls.update_playback_status(PlaybackState::Paused);
    if position_ms > 0 {
        controls.emit_seeked(position_ms);
    }
}

/// The album cover of a library track, or the picture inside a local file.
async fn local_art(db: &Database, item: &QueueItem) -> Option<String> {
    let cover_path = match item.track_id {
        Some(id) => db.get_track_cover_paths(id).await.ok().flatten()?.1,
        None => None,
    };
    let uri = item.uri.clone();
    crate::media_cache::run_thumbnail_job(move || {
        let size = crate::media_protocol::LARGE_COVER_SIZE;
        let from_album = cover_path
            .and_then(|cover| crate::media_cache::thumbnail_file(Path::new(&cover), size));
        let is_remote = ["http://", "https://", "auralune-provider://"]
            .iter()
            .any(|scheme| uri.starts_with(scheme));
        let thumbnail = from_album.or_else(|| {
            let local = (!is_remote).then(|| audio_engine::uri::local_path(&uri))?;
            crate::media_cache::thumbnail_for_audio(&local, size)
        })?;
        Some(audio_engine::uri::media_uri(&thumbnail.to_string_lossy()))
    })
    .await
    .ok()
    .flatten()
}
