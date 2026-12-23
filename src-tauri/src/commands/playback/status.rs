use super::PlaybackStatusDto;
use crate::setup::playback_ticker::PLAYBACK_ERROR_EVENT;
use crate::AppState;
use audio_engine::{EngineStatusSnapshot, PlayerEvent};
use domain::queue::QueueItem;
use domain::silence::SilenceTrimmingConfig;
use domain::PlaybackState;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};
use tauri::Emitter;
use tracing::{error, info, warn};

/// Whether the current source is a live stream (internet radio).
/// Finite remote tracks from search providers (`auralune-provider://` / `provider-*`) are NOT live streams.
pub(super) fn is_live_stream(current_track: Option<&QueueItem>, current_uri: Option<&str>) -> bool {
    if let Some(item) = current_track {
        if item.id.starts_with("provider-") || item.uri.starts_with("auralune-provider://") {
            return false;
        }
        item.id.starts_with("radio-")
            || (item.track_id.is_none()
                && (item.uri.starts_with("http://") || item.uri.starts_with("https://")))
    } else if let Some(uri) = current_uri {
        !uri.starts_with("auralune-provider://")
            && (uri.starts_with("http://") || uri.starts_with("https://"))
    } else {
        false
    }
}

/// Tells Discord and OS media controls that the current track started over (Repeat).
fn notify_track_looped(state: &AppState) {
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.track_looped();
    }
    state.integrations.media_controls.emit_seeked(0);
}

/// How often the desktop bar status is refreshed.
const WAYBAR_INTERVAL: Duration = Duration::from_millis(500);

/// What the ticker remembers from one tick to the next.
#[derive(Default)]
pub struct TickState {
    /// The newest spectrum; empty while nothing plays.
    spectrum: Vec<f32>,
    last_pos_ms: u64,
    last_track_id: Option<String>,
    waybar: Option<WaybarExport>,
}

impl TickState {
    /// State for the running app: also exports the desktop bar status where there is a bar.
    pub fn for_app() -> Self {
        Self {
            waybar: crate::platform::current_capabilities()
                .supports_waybar_ipc
                .then(WaybarExport::start)
                .flatten(),
            ..Self::default()
        }
    }

    /// Whether the same track went back (repeat, seek) since the last tick.
    fn jumped_back(&mut self, track_id: Option<&str>, pos_ms: u64) -> bool {
        let prev_pos = std::mem::replace(&mut self.last_pos_ms, pos_ms);
        if track_id != self.last_track_id.as_deref() {
            self.last_track_id = track_id.map(str::to_string);
            return false;
        }
        let is_loop_restart = prev_pos > 3000 && pos_ms < 2500;
        let is_major_rewind = prev_pos > pos_ms + 4000;
        track_id.is_some() && (is_loop_restart || is_major_rewind)
    }
}

/// Writes the desktop bar status on its own thread, so a slow disk never delays the ticker.
struct WaybarExport {
    tx: mpsc::Sender<desktop_integration::WaybarStatus>,
    last_sent: Instant,
}

impl WaybarExport {
    fn start() -> Option<Self> {
        let (tx, rx) = mpsc::channel::<desktop_integration::WaybarStatus>();
        std::thread::Builder::new()
            .name("auralune-waybar".into())
            .spawn(move || {
                while let Ok(mut status) = rx.recv() {
                    // After a slow write only the newest status matters.
                    while let Ok(newer) = rx.try_recv() {
                        status = newer;
                    }
                    let _ = desktop_integration::write_waybar_status(&status);
                }
            })
            .inspect_err(|e| warn!("Failed to start the Waybar status thread: {e}"))
            .ok()?;
        Some(Self {
            tx,
            last_sent: Instant::now(),
        })
    }

    fn on_tick(&mut self, snap: &EngineStatusSnapshot, pos_ms: u64, dur_ms: Option<u64>) {
        if self.last_sent.elapsed() < WAYBAR_INTERVAL {
            return;
        }
        self.last_sent = Instant::now();
        let _ = self.tx.send(waybar_status(snap, pos_ms, dur_ms));
    }
}

/// The status of one tick, with the engine settings that the rest of the tick needs. All of it
/// comes from one engine snapshot.
pub struct Tick {
    pub status: Arc<PlaybackStatusDto>,
    pub crossfade_ms: u64,
    pub silence_trimming: SilenceTrimmingConfig,
    pub is_overlapping: bool,
}

/// One playback ticker tick: the **only** place that drains the engine bus
/// (`poll_events`: EOS → next track, loop, tags, spectrum), detects position jumps back
/// and writes the Waybar status. Called only by `setup::playback_ticker`; commands
/// read [`snapshot_status`] or the buffered `AppState.last_status`.
pub fn tick_status(state: &AppState, tick: &mut TickState, errors: &mut Vec<String>) -> Tick {
    let mut pending_tags: Vec<String> = Vec::new();

    for event in state.engine.poll_events() {
        match event {
            PlayerEvent::Spectrum(mags) => {
                tick.spectrum = mags;
            }
            PlayerEvent::TrackLooped => {
                info!("get_status: received PlayerEvent::TrackLooped (track looped / Repeat)");
                notify_track_looped(state);
            }
            PlayerEvent::ReplayPending(uri) => {
                // A remote repeat resolves over the network: never on the ticker thread.
                let st = state.clone();
                state
                    .rt
                    .spawn_blocking(move || match st.engine.finish_replay(&uri) {
                        Ok(true) => notify_track_looped(&st),
                        Ok(false) => {}
                        Err(e) => {
                            let message = format!("Failed to repeat the remote track: {e}");
                            error!("{message}");
                            let code = crate::commands::error::CommandError::from(e).code;
                            if let Some(app) = st.providers.events.get() {
                                let _ = app.emit(
                                    PLAYBACK_ERROR_EVENT,
                                    serde_json::json!({ "message": message, "code": code }),
                                );
                            }
                        }
                    });
            }
            PlayerEvent::Tag(tag) => {
                pending_tags.push(tag);
            }
            PlayerEvent::AdvancePending(item) => {
                let st = state.clone();
                state
                    .rt
                    .spawn_blocking(move || match st.engine.finish_eos_advance(item) {
                        Ok(Some(played)) => {
                            if !played.id.starts_with("radio-") {
                                super::clear_radio_state(&st);
                            }
                            super::sync_mpris_from_queue_item(&played, &st);
                            crate::commands::queue::persist_queue_cursor(&st);
                            st.session_saver.request_save();
                        }
                        Ok(None) => {}
                        Err(e) => {
                            let message = format!("Failed to advance to next remote track: {e}");
                            error!("{message}");
                            // The code lets the UI offer a fix (e.g. open Settings → External tools).
                            let code = crate::commands::error::CommandError::from(e).code;
                            if let Some(app) = st.providers.events.get() {
                                let _ = app.emit(
                                    PLAYBACK_ERROR_EVENT,
                                    serde_json::json!({ "message": message, "code": code }),
                                );
                            }
                        }
                    });
            }
            PlayerEvent::Error(message) => {
                error!("Playback error: {message}");
                if message.contains("403") || message.contains("Forbidden") {
                    if let Some(item) = state.engine.current_item() {
                        if item.uri.starts_with("auralune-provider://") {
                            crate::commands::integrations::invalidate_provider_stream(
                                state, &item.uri,
                            );
                        }
                    }
                }
                errors.push(message);
            }
            _ => {}
        }
    }

    let snap = state.engine.status_snapshot();
    let live_stream = is_live_stream(snap.current_item.as_ref(), snap.current_uri.as_deref());

    if snap.state != PlaybackState::Playing {
        tick.spectrum.clear();
    }

    for tag in pending_tags {
        handle_stream_tag(state, snap.current_item.as_ref(), live_stream, tag);
    }
    if !live_stream {
        super::clear_radio_state(state);
    }

    let pos_ms = snap.position.map(|d| d.as_millis() as u64).unwrap_or(0);
    let dur_ms = snap.duration.map(|d| d.as_millis() as u64);

    let track_id = snap.current_item.as_ref().map(|item| item.id.as_str());
    let jumped_back = tick.jumped_back(track_id, pos_ms);
    if jumped_back && snap.state == PlaybackState::Playing {
        info!("Detected a position jump back/loop to {pos_ms} ms, syncing Discord RPC and MPRIS");
        if let Some(discord) = &state.integrations.discord_rpc {
            discord.update_playback_status(PlaybackState::Playing, pos_ms, dur_ms.unwrap_or(0));
        }
        state.integrations.media_controls.emit_seeked(pos_ms);
    }

    if let Some(waybar) = &mut tick.waybar {
        waybar.on_tick(&snap, pos_ms, dur_ms);
    }
    Tick {
        crossfade_ms: snap.crossfade_duration_ms,
        silence_trimming: snap.silence_trimming,
        is_overlapping: snap.is_overlapping,
        status: Arc::new(build_status_dto(
            state,
            snap,
            live_stream,
            tick.spectrum.clone(),
        )),
    }
}

fn handle_stream_tag(
    state: &AppState,
    current_track: Option<&QueueItem>,
    live_stream: bool,
    tag: String,
) {
    if !live_stream {
        super::clear_radio_state(state);
        return;
    }

    let unchanged = state
        .radio
        .lock()
        .map(|mut r| {
            if r.latest_tag.as_deref() == Some(tag.as_str()) {
                true
            } else {
                r.latest_tag = Some(tag.clone());
                false
            }
        })
        .unwrap_or(false);
    if unchanged {
        return;
    }

    info!("Received a tag from the live stream: {tag}");

    let station_album = current_track
        .map(|i| i.title.as_str())
        .unwrap_or(super::PLAYBACK_STATION_FALLBACK);
    super::handle_radio_tag_update(state, station_album, &tag);
}

fn waybar_status(
    snap: &EngineStatusSnapshot,
    pos_ms: u64,
    dur_ms: Option<u64>,
) -> desktop_integration::WaybarStatus {
    let (title, artist, album) = if let Some(item) = snap.current_item.as_ref() {
        (
            item.title.clone(),
            if item.artist.is_empty() {
                "Unknown Artist".to_string()
            } else {
                item.artist.clone()
            },
            item.album.clone().unwrap_or_default(),
        )
    } else {
        (
            "No Track".to_string(),
            "Auralune".to_string(),
            String::new(),
        )
    };

    let current_state = snap.state;
    let (state_str, class_str) = match current_state {
        PlaybackState::Playing => ("Playing", "playing"),
        PlaybackState::Paused => ("Paused", "paused"),
        PlaybackState::Stopped => ("Stopped", "stopped"),
    };

    let percentage = dur_ms
        .filter(|&d| d > 0)
        .map(|d| ((pos_ms as f64 / d as f64) * 100.0).clamp(0.0, 100.0) as u8)
        .unwrap_or(0);

    let vol_pct = (snap.volume * 100.0).clamp(0.0, 100.0) as u8;
    let text = if current_state == PlaybackState::Stopped || title == "No Track" {
        "Auralune: Stopped".to_string()
    } else {
        format!("{artist} - {title}")
    };
    let tooltip = format!("{title}\n{artist}\n{album}\nStatus: {state_str} | Vol: {vol_pct}%");

    desktop_integration::WaybarStatus {
        text,
        alt: class_str.to_string(),
        tooltip,
        class: class_str.to_string(),
        percentage,
        volume: vol_pct,
        art_url: None,
        title,
        artist,
        album,
        state: state_str.to_string(),
        position_ms: (pos_ms / 1000) * 1000,
        duration_ms: dur_ms.unwrap_or(0),
    }
}

/// Current playback status without side effects on the engine bus (does not call
/// `poll_events` or write Waybar), safe to call from commands.
pub fn snapshot_status(state: &AppState) -> PlaybackStatusDto {
    let snap = state.engine.status_snapshot();
    let live_stream = is_live_stream(snap.current_item.as_ref(), snap.current_uri.as_deref());
    let spectrum = if snap.state == PlaybackState::Playing {
        last_tick_spectrum(state)
    } else {
        Vec::new()
    };
    build_status_dto(state, snap, live_stream, spectrum)
}

/// The spectrum that the ticker reported last (only the ticker receives new ones).
fn last_tick_spectrum(state: &AppState) -> Vec<f32> {
    state
        .last_status
        .read()
        .ok()
        .and_then(|last| last.as_ref().map(|status| status.spectrum.clone()))
        .unwrap_or_default()
}

fn build_status_dto(
    state: &AppState,
    snap: EngineStatusSnapshot,
    live_stream: bool,
    spectrum: Vec<f32>,
) -> PlaybackStatusDto {
    let pos_ms = snap.position.map(|d| d.as_millis() as u64).unwrap_or(0);
    let dur_ms = snap.duration.map(|d| d.as_millis() as u64);

    let (live_stream_title, live_stream_cover_url) = if live_stream {
        state
            .radio
            .lock()
            .ok()
            .map(|r| {
                let active_stream_id = r.active.as_ref().map(|a| a.stream_id);
                let cover = r
                    .latest_cover
                    .as_ref()
                    .and_then(|(sid, url)| (active_stream_id == Some(*sid)).then(|| url.clone()));
                (r.latest_tag.clone(), cover)
            })
            .unwrap_or((None, None))
    } else {
        (None, None)
    };

    let provider_cover_url = snap
        .current_item
        .as_ref()
        .filter(|item| item.uri.starts_with("auralune-provider://"))
        .and_then(|item| {
            state
                .providers
                .covers
                .read()
                .ok()
                .and_then(|cache| cache.get(&item.uri).cloned())
                .or_else(|| {
                    state
                        .providers
                        .track_meta
                        .read()
                        .ok()
                        .and_then(|meta| meta.get(&item.uri).and_then(|m| m.cover_url.clone()))
                })
                .or_else(|| {
                    providers::parse_logical_uri(&item.uri).and_then(|(pid, kind, ext_id)| {
                        crate::commands::integrations::search::cache_meta::effective_provider_cover_url(
                            &pid, kind, &ext_id, None,
                        )
                    })
                })
        });

    PlaybackStatusDto {
        state: snap.state,
        position_ms: pos_ms,
        duration_ms: dur_ms,
        volume: snap.volume,
        pitch_semitones: snap.dsp_params.pitch_semitones,
        tempo_ratio: snap.dsp_params.tempo_ratio,
        rate_ratio: snap.dsp_params.rate_ratio,
        engine: snap.dsp_params.engine,
        capabilities: snap.capabilities,
        loop_mode: snap.loop_mode,
        shuffle: snap.shuffle,
        stop_after_current: snap.stop_after_current,
        current_index: snap.current_index,
        shuffle_cursor: snap.shuffle_cursor,
        queue_items_revision: snap.queue_items_revision,
        current_track: snap.current_item,
        equalizer_enabled: snap.equalizer_enabled,
        equalizer_bands: snap.equalizer_bands,
        parametric_eq_enabled: snap.parametric_eq_enabled,
        compressor_enabled: snap.compressor_enabled,
        saturator_enabled: snap.saturator_enabled,
        limiter_enabled: snap.limiter_enabled,
        clip_detected: snap.clip_detected,
        spectrum,
        replaygain_config: snap.replaygain_config,
        replaygain_status: snap.replaygain_status,
        live_stream_title,
        live_stream_cover_url,
        provider_cover_url,
        is_stems_active: snap.is_stems_active,
        active_stem_project_id: snap.active_stem_project_id,
        is_loading: snap.is_loading,
        processing_stages: snap.processing_stages,
    }
}
