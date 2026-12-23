//! Sends track and playback changes to the desktop.

use super::*;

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
