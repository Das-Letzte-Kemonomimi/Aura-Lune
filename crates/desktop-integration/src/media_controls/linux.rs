//! MPRIS 2.2 D-Bus interfaces for Auralune on Linux.

use super::{MediaControls, MediaTrackInfo};
use crate::bridge::{EngineHostBridge, PlaybackHostBridge};
use audio_engine::AudioEngine;
use domain::PlaybackState;
use mpris_server::zbus::fdo;
use mpris_server::{
    LoopStatus, Metadata, PlaybackRate, PlaybackStatus, PlayerInterface, Property, RootInterface,
    Server, Signal, Time, TrackId, Volume,
};
use std::sync::{Arc, Mutex};
use tracing::{debug, info};

/// Alias emphasising the [`MediaControls`] role.
pub type MprisMediaControls = MprisController;

/// Object handling RPC calls from the desktop environment (KDE/GNOME/Waybar/playerctl).
#[derive(Clone)]
pub struct AuraluneMprisHandler {
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    current_track: Arc<Mutex<Option<MediaTrackInfo>>>,
}

impl AuraluneMprisHandler {
    pub fn new(engine: Arc<AudioEngine>) -> Self {
        let bridge: Arc<dyn PlaybackHostBridge> = Arc::new(EngineHostBridge::new(engine.clone()));
        Self::with_bridge(engine, bridge)
    }

    pub fn with_bridge(engine: Arc<AudioEngine>, bridge: Arc<dyn PlaybackHostBridge>) -> Self {
        Self {
            engine,
            bridge,
            current_track: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_track_info(&self, info: MediaTrackInfo) {
        let mut cur = self
            .current_track
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *cur = Some(info);
    }
}

impl RootInterface for AuraluneMprisHandler {
    async fn raise(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Raise()");
        Ok(())
    }

    async fn quit(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Quit()");
        self.on_bridge(|b| b.quit()).await;
        Ok(())
    }

    async fn can_quit(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn set_fullscreen(&self, _fullscreen: bool) -> mpris_server::zbus::Result<()> {
        Ok(())
    }

    async fn can_set_fullscreen(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn can_raise(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn has_track_list(&self) -> fdo::Result<bool> {
        Ok(false)
    }

    async fn identity(&self) -> fdo::Result<String> {
        Ok("Auralune".to_string())
    }

    async fn desktop_entry(&self) -> fdo::Result<String> {
        // Inside Flatpak the desktop entry is named after the app ID, which Flatpak puts here.
        Ok(std::env::var("FLATPAK_ID").unwrap_or_else(|_| "auralune-desktop".to_string()))
    }

    async fn supported_uri_schemes(&self) -> fdo::Result<Vec<String>> {
        Ok(vec!["file".into(), "http".into(), "https".into()])
    }

    async fn supported_mime_types(&self) -> fdo::Result<Vec<String>> {
        Ok(vec![
            "audio/flac".into(),
            "audio/mpeg".into(),
            "audio/ogg".into(),
            "audio/opus".into(),
            "audio/x-wav".into(),
            "audio/aac".into(),
            "audio/mp4".into(),
        ])
    }
}

impl AuraluneMprisHandler {
    /// Runs a host bridge operation off the D-Bus executor thread.
    ///
    /// Methods that switch tracks or seek sleep for the micro-fades (up to ~150 ms);
    /// called directly, they would block the Tokio thread serving MPRIS requests.
    async fn on_bridge<T, F>(&self, f: F) -> Option<T>
    where
        T: Send + 'static,
        F: FnOnce(&dyn PlaybackHostBridge) -> T + Send + 'static,
    {
        let bridge = Arc::clone(&self.bridge);
        tokio::task::spawn_blocking(move || f(bridge.as_ref()))
            .await
            .ok()
    }

    /// Reads from the engine off the D-Bus executor thread: its locks are held during fades and
    /// track switches.
    async fn on_engine<T, F>(&self, f: F) -> fdo::Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&AudioEngine) -> T + Send + 'static,
    {
        let engine = Arc::clone(&self.engine);
        tokio::task::spawn_blocking(move || f(&engine))
            .await
            .map_err(|e| fdo::Error::Failed(e.to_string()))
    }
}

impl PlayerInterface for AuraluneMprisHandler {
    async fn next(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Next()");
        let _ = self.on_bridge(|b| b.next()).await;
        Ok(())
    }

    async fn previous(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Previous()");
        let _ = self.on_bridge(|b| b.previous()).await;
        Ok(())
    }

    async fn pause(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Pause()");
        self.on_bridge(|b| b.pause()).await;
        Ok(())
    }

    async fn play_pause(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: PlayPause()");
        self.on_bridge(|b| b.play_pause()).await;
        Ok(())
    }

    async fn stop(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Stop()");
        self.on_bridge(|b| b.stop()).await;
        Ok(())
    }

    async fn play(&self) -> fdo::Result<()> {
        info!("MPRIS D-Bus: Play()");
        self.on_bridge(|b| b.play()).await;
        Ok(())
    }

    async fn seek(&self, offset: Time) -> fdo::Result<()> {
        let offset_ms = offset.as_millis();
        info!("MPRIS D-Bus: Seek({offset_ms} ms)");
        self.on_bridge(move |b| b.seek_by(offset_ms)).await;
        Ok(())
    }

    async fn set_position(&self, _track_id: TrackId, position: Time) -> fdo::Result<()> {
        let pos_ms = position.as_millis().max(0) as u64;
        info!("MPRIS D-Bus: SetPosition({pos_ms} ms)");
        self.on_bridge(move |b| b.seek_to(pos_ms)).await;
        Ok(())
    }

    async fn open_uri(&self, uri: String) -> fdo::Result<()> {
        info!("MPRIS D-Bus: OpenUri({uri})");
        if !is_openable_uri(&uri) {
            return Err(fdo::Error::InvalidArgs(format!(
                "Unsupported URI (expected an existing local audio file or http(s) stream): {uri}"
            )));
        }
        self.on_bridge(move |b| b.open_uri(&uri)).await;
        Ok(())
    }

    async fn playback_status(&self) -> fdo::Result<PlaybackStatus> {
        Ok(mpris_status(self.on_engine(|e| e.state()).await?))
    }

    async fn loop_status(&self) -> fdo::Result<LoopStatus> {
        let status = match self.on_engine(|e| e.loop_mode()).await? {
            domain::LoopMode::None => LoopStatus::None,
            domain::LoopMode::Track => LoopStatus::Track,
            domain::LoopMode::Queue => LoopStatus::Playlist,
        };
        Ok(status)
    }

    async fn set_loop_status(&self, loop_status: LoopStatus) -> mpris_server::zbus::Result<()> {
        let mode = match loop_status {
            LoopStatus::None => domain::LoopMode::None,
            LoopStatus::Track => domain::LoopMode::Track,
            LoopStatus::Playlist => domain::LoopMode::Queue,
        };
        self.on_bridge(move |b| b.set_loop_mode(mode)).await;
        Ok(())
    }

    async fn rate(&self) -> fdo::Result<PlaybackRate> {
        self.on_engine(|e| e.dsp_params().rate_ratio).await
    }

    async fn set_rate(&self, rate: PlaybackRate) -> mpris_server::zbus::Result<()> {
        // MPRIS: a Rate of 0.0 means pause. A tempo change rebuilds the DSP, so off the D-Bus executor.
        if rate <= 0.0 {
            self.on_bridge(|b| b.pause()).await;
        } else {
            self.on_bridge(move |b| b.set_rate_ratio(rate)).await;
        }
        Ok(())
    }

    async fn shuffle(&self) -> fdo::Result<bool> {
        self.on_engine(|e| e.shuffle()).await
    }

    async fn set_shuffle(&self, shuffle: bool) -> mpris_server::zbus::Result<()> {
        self.on_bridge(move |b| b.set_shuffle(shuffle)).await;
        Ok(())
    }

    async fn metadata(&self) -> fdo::Result<Metadata> {
        let track = self
            .current_track
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(track) = track {
            let mut builder = Metadata::builder()
                .title(&track.title)
                .artist([&track.artist])
                .album(&track.album)
                .length(Time::from_millis(track.duration_ms as i64));

            if let Some(art) = &track.art_url {
                builder = builder.art_url(art);
            }
            return Ok(builder.build());
        }

        let (queue_item, engine_duration_ms) = self
            .on_engine(|e| {
                let duration_ms = e.duration().map_or(0, |d| d.as_millis() as i64);
                (e.current_queue_item(), duration_ms)
            })
            .await?;
        if let Some(queue_item) = queue_item {
            let dur_ms = if queue_item.duration_ms > 0 {
                queue_item.duration_ms as i64
            } else {
                engine_duration_ms
            };
            let album_str = queue_item
                .album
                .unwrap_or_else(|| "Auralune Library".to_string());
            let meta = Metadata::builder()
                .title(&queue_item.title)
                .artist([&queue_item.artist])
                .album(&album_str)
                .length(Time::from_millis(dur_ms))
                .build();
            Ok(meta)
        } else {
            let meta = Metadata::builder()
                .title("Auralune Player")
                .artist(["Kitsune"])
                .length(Time::from_millis(engine_duration_ms))
                .build();
            Ok(meta)
        }
    }

    async fn volume(&self) -> fdo::Result<Volume> {
        Ok(self.engine.volume())
    }

    async fn set_volume(&self, volume: Volume) -> mpris_server::zbus::Result<()> {
        self.on_bridge(move |b| b.set_volume(volume)).await;
        Ok(())
    }

    async fn position(&self) -> fdo::Result<Time> {
        let position = self.on_engine(|e| e.position()).await?;
        Ok(Time::from_millis(
            position.map_or(0, |d| d.as_millis() as i64),
        ))
    }

    async fn minimum_rate(&self) -> fdo::Result<PlaybackRate> {
        Ok(0.25)
    }

    async fn maximum_rate(&self) -> fdo::Result<PlaybackRate> {
        Ok(4.0)
    }

    async fn can_go_next(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_go_previous(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_play(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_pause(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_seek(&self) -> fdo::Result<bool> {
        Ok(true)
    }

    async fn can_control(&self) -> fdo::Result<bool> {
        Ok(true)
    }
}

fn mpris_status(state: PlaybackState) -> PlaybackStatus {
    match state {
        PlaybackState::Playing => PlaybackStatus::Playing,
        PlaybackState::Paused => PlaybackStatus::Paused,
        PlaybackState::Stopped => PlaybackStatus::Stopped,
    }
}

enum MprisOp {
    Track(MediaTrackInfo),
    PlaybackStatus(PlaybackState),
    Seeked(u64),
    Volume(f64),
}

/// D-Bus MPRIS controller that manages the server and sends PropertiesChanged signals.
pub struct MprisController {
    server: Arc<Server<AuraluneMprisHandler>>,
    handler: AuraluneMprisHandler,
    tx: tokio::sync::mpsc::UnboundedSender<MprisOp>,
}

impl MprisController {
    /// Initialises and registers the player on the D-Bus session bus as org.mpris.MediaPlayer2.auralune.
    pub async fn start(engine: Arc<AudioEngine>) -> Result<Self, mpris_server::zbus::Error> {
        let bridge: Arc<dyn PlaybackHostBridge> = Arc::new(EngineHostBridge::new(engine.clone()));
        Self::start_with_bridge(engine, bridge).await
    }

    /// Initialises MPRIS routing all control commands through the host coordinator `bridge`.
    pub async fn start_with_bridge(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
    ) -> Result<Self, mpris_server::zbus::Error> {
        let handler = AuraluneMprisHandler::with_bridge(engine, bridge);
        let server = Arc::new(Server::new("auralune", handler.clone()).await?);
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let bg_server = Arc::clone(&server);
        let bg_handler = handler.clone();
        tokio::spawn(async move {
            // Clients are told only about real changes; each signal wakes all of them.
            let mut last_status = None;
            let mut last_volume = None;
            while let Some(op) = rx.recv().await {
                match op {
                    MprisOp::Track(info) => Self::apply_track(&bg_server, &bg_handler, info).await,
                    MprisOp::PlaybackStatus(state) => {
                        if last_status.replace(state) != Some(state) {
                            Self::apply_playback_status(&bg_server, state).await;
                        }
                    }
                    MprisOp::Seeked(position_ms) => {
                        Self::apply_seeked(&bg_server, position_ms).await;
                    }
                    MprisOp::Volume(volume) => {
                        if last_volume.replace(volume) != Some(volume) {
                            Self::apply_volume(&bg_server, volume).await;
                        }
                    }
                }
            }
        });

        info!("Registered the MPRIS D-Bus service: org.mpris.MediaPlayer2.auralune");
        Ok(Self {
            server,
            handler,
            tx,
        })
    }

    async fn apply_track(
        server: &Server<AuraluneMprisHandler>,
        handler: &AuraluneMprisHandler,
        info: MediaTrackInfo,
    ) {
        let mut builder = Metadata::builder()
            .title(&info.title)
            .artist([&info.artist])
            .album(&info.album)
            .length(Time::from_millis(info.duration_ms as i64));

        if let Some(art) = &info.art_url {
            builder = builder.art_url(art);
        }

        let metadata = builder.build();
        handler.set_track_info(info);

        if let Err(e) = server
            .properties_changed([Property::Metadata(metadata)])
            .await
        {
            debug!("Failed to send PropertiesChanged(Metadata): {e}");
        }
    }

    async fn apply_playback_status(server: &Server<AuraluneMprisHandler>, state: PlaybackState) {
        if let Err(e) = server
            .properties_changed([Property::PlaybackStatus(mpris_status(state))])
            .await
        {
            debug!("Failed to send PropertiesChanged(PlaybackStatus): {e}");
        }
    }

    async fn apply_seeked(server: &Server<AuraluneMprisHandler>, position_ms: u64) {
        let time = Time::from_millis(position_ms as i64);
        if let Err(e) = server.emit(Signal::Seeked { position: time }).await {
            debug!("Failed to send the Seeked signal: {e}");
        }
    }

    async fn apply_volume(server: &Server<AuraluneMprisHandler>, volume: f64) {
        if let Err(e) = server.properties_changed([Property::Volume(volume)]).await {
            debug!("Failed to send PropertiesChanged(Volume): {e}");
        }
    }

    /// Enqueues a metadata update in strict FIFO order without spawning a separate task.
    pub fn enqueue_track(&self, info: MediaTrackInfo) {
        let _ = self.tx.send(MprisOp::Track(info));
    }

    /// Enqueues a playback status update in strict FIFO order without spawning a separate task.
    pub fn enqueue_playback_status(&self, state: PlaybackState) {
        let _ = self.tx.send(MprisOp::PlaybackStatus(state));
    }

    /// Enqueues a seek signal in strict FIFO order without spawning a separate task.
    pub fn enqueue_seeked(&self, position_ms: u64) {
        let _ = self.tx.send(MprisOp::Seeked(position_ms));
    }

    /// Enqueues a volume update in strict FIFO order without spawning a separate task.
    pub fn enqueue_volume(&self, volume: f64) {
        let _ = self.tx.send(MprisOp::Volume(volume));
    }

    /// Updates the metadata of the playing track and emits PropertiesChanged on the D-Bus bus.
    pub async fn update_track(&self, info: MediaTrackInfo) {
        Self::apply_track(&self.server, &self.handler, info).await;
    }

    /// Updates the playback status on the D-Bus bus.
    pub async fn update_playback_status(&self, state: PlaybackState) {
        Self::apply_playback_status(&self.server, state).await;
    }

    /// Tells the desktop environment that a seek happened (Seeked signal).
    pub async fn emit_seeked(&self, position_ms: u64) {
        Self::apply_seeked(&self.server, position_ms).await;
    }

    /// Updates the volume on the D-Bus bus.
    pub async fn update_volume(&self, volume: f64) {
        Self::apply_volume(&self.server, volume).await;
    }
}

impl MediaControls for MprisController {
    fn update_track(&self, info: MediaTrackInfo) {
        self.enqueue_track(info);
    }

    fn update_playback_status(&self, state: PlaybackState) {
        self.enqueue_playback_status(state);
    }

    fn update_volume(&self, volume: f64) {
        self.enqueue_volume(volume);
    }

    fn emit_seeked(&self, position_ms: u64) {
        self.enqueue_seeked(position_ms);
    }

    fn is_active(&self) -> bool {
        true
    }

    fn backend_name(&self) -> &'static str {
        "MPRIS v2 D-Bus"
    }
}

/// Whether an `OpenUri` from the session bus may be played: an `http(s)` stream or an existing
/// local audio file (`file://` or a path), so no other D-Bus client can pass an arbitrary
/// file or GStreamer scheme through it.
fn is_openable_uri(uri: &str) -> bool {
    if uri.starts_with("http://") || uri.starts_with("https://") {
        return true;
    }
    if uri.contains("://") && !uri.starts_with("file://") {
        return false;
    }
    let path = audio_engine::uri::local_path(uri);
    let Ok(resolved) = path.canonicalize() else {
        return false;
    };
    let resolved = domain::paths::strip_verbatim_prefix(resolved);
    resolved.is_file()
        && domain::paths::has_allowed_extension(&resolved, domain::paths::AUDIO_EXTENSIONS)
}
