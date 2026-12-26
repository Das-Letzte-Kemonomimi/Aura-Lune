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
pub(crate) use desktop_sync::parse_discord_metadata_keys;
pub use desktop_sync::*;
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
use tracing::info;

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
    pub latest_cover: Option<(u64, String)>,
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

pub async fn resolve_queue_item(path: &str, state: &AppState) -> QueueItem {
    let mut track_opt = state
        .db
        .find_track_by_path_or_uri(path)
        .await
        .ok()
        .flatten();
    if track_opt.is_none()
        && let Ok(canonical) = tokio::fs::canonicalize(path).await
    {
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
