use super::engine_events::handle_player_event;
use super::{PLAYBACK_STATION_FALLBACK, PlaybackStatusDto, clear_radio_state, is_provider_uri};
use crate::AppState;
use crate::commands::integrations::search::cache_meta::effective_provider_cover_url;
use crate::commands::paths::is_web_url;
use audio_engine::EngineStatusSnapshot;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::PlaybackState;
use domain::queue::QueueItem;
use domain::silence::SilenceTrimmingConfig;
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};
use tracing::{info, warn};

/// Whether the current source is a live stream (internet radio).
/// Finite remote tracks from search providers (`auralune-provider://` / `provider-*`) are NOT live streams.
pub(super) fn is_live_stream(current_track: Option<&QueueItem>, current_uri: Option<&str>) -> bool {
    let Some(item) = current_track else {
        return current_uri.is_some_and(is_web_url);
    };
    let is_provider_track = item.id.starts_with("provider-") || is_provider_uri(&item.uri);
    !is_provider_track
        && (item.is_radio_station() || (item.track_id.is_none() && is_web_url(&item.uri)))
}

/// How often the desktop bar status is refreshed.
const WAYBAR_INTERVAL: Duration = Duration::from_millis(500);
/// An unchanged status is written again this often, in case something removed the file.
const WAYBAR_REWRITE_INTERVAL: Duration = Duration::from_secs(10);

/// What the ticker remembers from one tick to the next.
#[derive(Default)]
pub struct TickState {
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
    last_checked: Instant,
    last_sent: Option<(Instant, desktop_integration::WaybarStatus)>,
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
            last_checked: Instant::now(),
            last_sent: None,
        })
    }

    fn on_tick(&mut self, snap: &EngineStatusSnapshot, pos_ms: u64, dur_ms: Option<u64>) {
        if self.last_checked.elapsed() < WAYBAR_INTERVAL {
            return;
        }
        let now = Instant::now();
        self.last_checked = now;
        let status = waybar_status(snap, pos_ms, dur_ms);
        let is_written = self.last_sent.as_ref().is_some_and(|(sent_at, sent)| {
            *sent == status && now.duration_since(*sent_at) < WAYBAR_REWRITE_INTERVAL
        });
        if is_written {
            return;
        }
        self.last_sent = Some((now, status.clone()));
        let _ = self.tx.send(status);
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
/// (`poll_events`: end of track, loop, tags; see `engine_events`), detects position jumps back
/// and writes the Waybar status. Called only by `setup::playback_ticker`; commands
/// read [`snapshot_status`] or the buffered `AppState.last_status`.
pub fn tick_status(state: &AppState, tick: &mut TickState, errors: &mut Vec<String>) -> Tick {
    let mut pending_tags: Vec<String> = Vec::new();

    for event in state.engine.poll_events() {
        handle_player_event(state, event, &mut pending_tags, errors);
    }

    let snap = state.engine.status_snapshot();
    let live_stream = is_live_stream(snap.current_item.as_ref(), snap.current_uri.as_deref());

    if live_stream {
        let station = snap
            .current_item
            .as_ref()
            .map_or(PLAYBACK_STATION_FALLBACK, |item| &item.title);
        for tag in pending_tags {
            handle_stream_tag(state, station, tag);
        }
    } else {
        clear_radio_state(state);
    }

    let pos_ms = snap.position.map_or(0, |d| d.as_millis() as u64);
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
        status: Arc::new(build_status_dto(state, snap, live_stream)),
    }
}

fn handle_stream_tag(state: &AppState, station: &str, tag: String) {
    {
        let mut radio = state.radio.lock_safe();
        if radio.latest_tag.as_ref() == Some(&tag) {
            return;
        }
        radio.latest_tag = Some(tag.clone());
    }
    info!("Received a tag from the live stream: {tag}");
    super::handle_radio_tag_update(state, station, &tag);
}

fn waybar_status(
    snap: &EngineStatusSnapshot,
    pos_ms: u64,
    dur_ms: Option<u64>,
) -> desktop_integration::WaybarStatus {
    let (title, artist, album) = match &snap.current_item {
        Some(item) => {
            let artist = match item.artist.as_str() {
                "" => "Unknown Artist",
                artist => artist,
            };
            let album = item.album.as_deref().unwrap_or_default();
            (item.title.as_str(), artist, album)
        }
        None => ("No Track", "Auralune", ""),
    };

    // A track that loads counts as stopped in the engine, and it is about to play.
    let current_state = match snap.state {
        PlaybackState::Stopped if snap.is_loading => PlaybackState::Playing,
        state => state,
    };
    let (state_str, class_str) = match current_state {
        PlaybackState::Playing => ("Playing", "playing"),
        PlaybackState::Paused => ("Paused", "paused"),
        PlaybackState::Stopped => ("Stopped", "stopped"),
    };

    let percentage = dur_ms.filter(|&d| d > 0).map_or(0, |d| {
        ((pos_ms as f64 / d as f64) * 100.0).clamp(0.0, 100.0) as u8
    });

    let volume = (snap.volume * 100.0).clamp(0.0, 100.0) as u8;
    let text = if current_state == PlaybackState::Stopped || title == "No Track" {
        "Auralune: Stopped".to_string()
    } else {
        format!("{artist} - {title}")
    };

    desktop_integration::WaybarStatus {
        text,
        alt: class_str.to_string(),
        tooltip: format!("{title}\n{artist}\n{album}\nStatus: {state_str} | Vol: {volume}%"),
        class: class_str.to_string(),
        percentage,
        volume,
        art_url: None,
        title: title.to_string(),
        artist: artist.to_string(),
        album: album.to_string(),
        state: state_str.to_string(),
        position_ms: (pos_ms / 1000) * 1000,
        duration_ms: dur_ms.unwrap_or(0),
    }
}

fn provider_cover_url(state: &AppState, uri: &str) -> Option<String> {
    if !is_provider_uri(uri) {
        return None;
    }
    let known = state.providers.covers.read_safe().get(uri).cloned();
    known
        .or_else(|| {
            let meta = state.providers.track_meta.read_safe();
            meta.get(uri).and_then(|meta| meta.cover_url.clone())
        })
        .or_else(|| {
            let (provider, kind, external_id) = providers::parse_logical_uri(uri)?;
            effective_provider_cover_url(&provider, kind, &external_id, None)
        })
}

/// Current playback status without side effects on the engine bus (does not call
/// `poll_events` or write Waybar), safe to call from commands.
pub fn snapshot_status(state: &AppState) -> PlaybackStatusDto {
    let snap = state.engine.status_snapshot();
    let live_stream = is_live_stream(snap.current_item.as_ref(), snap.current_uri.as_deref());
    build_status_dto(state, snap, live_stream)
}

/// The length that the status reports: the engine's, or, while stopped, the one the current
/// track is listed with. The engine learns a length only once the track runs, so a restored
/// track would otherwise have a position but no length, and the seek bars show it at the end.
pub fn status_duration_ms(snap: &EngineStatusSnapshot) -> Option<u64> {
    if let Some(duration) = snap.duration {
        return Some(duration.as_millis() as u64);
    }
    if snap.state != PlaybackState::Stopped {
        return None;
    }
    snap.current_item
        .as_ref()
        .map(|item| item.duration_ms)
        .filter(|&ms| ms > 0)
}

fn build_status_dto(
    state: &AppState,
    snap: EngineStatusSnapshot,
    live_stream: bool,
) -> PlaybackStatusDto {
    let pos_ms = snap.position.map_or(0, |d| d.as_millis() as u64);
    let dur_ms = status_duration_ms(&snap);

    let (live_stream_title, live_stream_cover_url) = if live_stream {
        let radio = state.radio.lock_safe();
        (radio.latest_tag.clone(), radio.latest_cover.clone())
    } else {
        (None, None)
    };
    let provider_cover_url = snap
        .current_item
        .as_ref()
        .and_then(|item| provider_cover_url(state, &item.uri));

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
        replaygain_config: snap.replaygain_config,
        replaygain_status: snap.replaygain_status,
        live_stream_title,
        live_stream_cover_url,
        provider_cover_url,
        is_stems_active: snap.is_stems_active,
        active_stem_project_id: snap.active_stem_project_id,
        is_loading: snap.is_loading,
        processing_stages: snap.processing_stages,
        audio_path: snap.audio_path,
    }
}
