//! MPRIS 2.2 D-Bus interfaces for Auralune on Linux.

mod controller;
mod handler;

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

pub use controller::*;
use handler::mpris_status;
pub use handler::*;

/// Alias emphasising the [`MediaControls`] role.
pub type MprisMediaControls = MprisController;
