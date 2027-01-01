mod commands;
mod desktop_sync;
mod dto;
mod engine_events;
mod paths;
mod radio;
mod radio_covers;
mod status;
mod transport;

use super::error::CommandError;
use crate::AppState;
use crate::commands::queue::after_track_switch;
use audio_engine::sync::{LockExt, RwLockExt};
pub use desktop_sync::*;
pub(crate) use desktop_sync::{cover_key, parse_discord_metadata_keys};
use domain::PlaybackState;
use domain::bit_perfect::ProcessingStage;
use domain::output_path::AudioPathInfo;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::ReplayGainConfig;
use dsp_api::{DspCapabilities, DspEngine};
pub(crate) use engine_events::track_loop_count;
pub use radio::*;
pub use radio_covers::*;
use serde::{Deserialize, Serialize};
pub use status::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State};
use tracing::{info, warn};

pub use commands::*;
pub use dto::*;
pub use paths::*;
pub use transport::*;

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
    /// The cover found for the song on air.
    pub latest_cover: Option<String>,
}

/// Clears live stream radio state (stream context, ICY tag, and resolved online cover).
pub fn clear_radio_state(state: &AppState) {
    *state.radio.lock_safe() = RadioRuntimeState::default();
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
                    let guard = this.last_sent.lock_safe();
                    guard
                        .map(|t| MPRIS_VOLUME_INTERVAL.saturating_sub(t.elapsed()))
                        .unwrap_or(Duration::ZERO)
                };
                if !wait.is_zero() {
                    tokio::time::sleep(wait).await;
                }
                this.scheduled.store(false, Ordering::SeqCst);
                let vol = f64::from_bits(this.pending_bits.load(Ordering::SeqCst));
                *this.last_sent.lock_safe() = Some(Instant::now());
                m.update_volume(vol);
                if !this.scheduled.load(Ordering::SeqCst) {
                    break;
                }
            }
        });
    }
}

/// The queue item of a file that is not in the library: its tags, or else its file name.
pub(super) async fn queue_item_from_tags(path: &str) -> QueueItem {
    let stem = Path::new(path)
        .file_stem()
        .map_or("Unknown Track".into(), |stem| stem.to_string_lossy());
    let (named_artist, named_title) = match stem.split_once(" - ") {
        Some((artist, title)) => (artist.trim(), title.trim()),
        None => ("Local File", stem.as_ref()),
    };

    // Reading tags (lofty) is blocking I/O, so off the Tokio threads. The path may come from the UI.
    let owned_path = path.to_string();
    let tags = tokio::task::spawn_blocking(move || {
        let source = playable_source(&owned_path).ok()?;
        audio_engine::read_track_metadata(&source).ok()
    })
    .await
    .ok()
    .flatten();
    let (title, artist, album) = match tags {
        Some(tags) => (tags.title, tags.artist, tags.album),
        None => Default::default(),
    };
    let or_named = |tag: String, named: &str| {
        if tag.trim().is_empty() {
            named.to_string()
        } else {
            tag
        }
    };

    QueueItem {
        id: crate::commands::queue::new_queue_item_id("file"),
        track_id: None,
        uri: path.to_string(),
        title: or_named(title, named_title),
        artist: or_named(artist, named_artist),
        album,
        duration_ms: 0,
    }
}

/// Whether an address names a track of a provider, such as YouTube Music.
pub fn is_provider_uri(uri: &str) -> bool {
    uri.starts_with("auralune-provider://")
}
