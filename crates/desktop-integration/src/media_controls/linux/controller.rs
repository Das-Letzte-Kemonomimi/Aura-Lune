//! Sends track and playback changes to the desktop.

use super::handler::{AuraluneMprisHandler, mpris_status};
use crate::bridge::PlaybackHostBridge;
use crate::media_controls::{MediaControls, MediaTrackInfo};
use audio_engine::AudioEngine;
use domain::PlaybackState;
use mpris_server::{Property, Server, Signal, Time, zbus};
use std::sync::Arc;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tracing::debug;

enum MprisOp {
    Track(MediaTrackInfo),
    PlaybackStatus(PlaybackState),
    Seeked(u64),
    Volume(f64),
}

/// The player on the D-Bus session bus. A background task sends its updates in order.
pub struct MprisController {
    tx: UnboundedSender<MprisOp>,
}

impl MprisController {
    /// Registers the player as `org.mpris.MediaPlayer2.auralune`. What the desktop asks for goes
    /// through the host coordinator `bridge`.
    pub async fn start(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
    ) -> Result<Self, zbus::Error> {
        let server = Server::new("auralune", AuraluneMprisHandler::new(engine, bridge)).await?;
        let (tx, rx) = unbounded_channel();
        tokio::spawn(publish(server, rx));
        Ok(Self { tx })
    }

    fn send(&self, op: MprisOp) {
        let _ = self.tx.send(op);
    }
}

async fn publish(server: Server<AuraluneMprisHandler>, mut rx: UnboundedReceiver<MprisOp>) {
    // Clients are told only about real changes; each signal wakes all of them.
    let mut last_status = None;
    let mut last_volume = None;
    while let Some(op) = rx.recv().await {
        let changed = match op {
            MprisOp::Track(info) => Property::Metadata(server.imp().show_track(info)),
            MprisOp::PlaybackStatus(state) if last_status.replace(state) != Some(state) => {
                Property::PlaybackStatus(mpris_status(state))
            }
            MprisOp::Volume(volume) if last_volume.replace(volume) != Some(volume) => {
                Property::Volume(volume)
            }
            MprisOp::PlaybackStatus(_) | MprisOp::Volume(_) => continue,
            MprisOp::Seeked(position_ms) => {
                let position = Time::from_millis(position_ms as i64);
                if let Err(e) = server.emit(Signal::Seeked { position }).await {
                    debug!("Failed to send the Seeked signal: {e}");
                }
                continue;
            }
        };
        if let Err(e) = server.properties_changed([changed]).await {
            debug!("Failed to send PropertiesChanged: {e}");
        }
    }
}

impl MediaControls for MprisController {
    fn update_track(&self, info: MediaTrackInfo) {
        self.send(MprisOp::Track(info));
    }

    fn update_playback_status(&self, state: PlaybackState) {
        self.send(MprisOp::PlaybackStatus(state));
    }

    fn update_volume(&self, volume: f64) {
        self.send(MprisOp::Volume(volume));
    }

    fn emit_seeked(&self, position_ms: u64) {
        self.send(MprisOp::Seeked(position_ms));
    }

    fn is_active(&self) -> bool {
        true
    }

    fn backend_name(&self) -> &'static str {
        "MPRIS v2 D-Bus"
    }
}
