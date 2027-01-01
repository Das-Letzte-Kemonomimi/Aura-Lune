//! Shell IPC does nothing outside Linux.

use super::WaybarStatus;
use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use std::io;
use std::sync::Arc;

pub fn write_waybar_status(_status: &WaybarStatus) -> io::Result<()> {
    Ok(())
}

pub fn cleanup_waybar_status() {}

pub struct ControlIpcServer;

impl ControlIpcServer {
    pub fn with_bridge(_engine: Arc<AudioEngine>, _bridge: Arc<dyn PlaybackHostBridge>) -> Self {
        Self
    }

    pub fn start(&self, _rt: &tokio::runtime::Runtime) {}

    pub fn stop(&self) {}
}
