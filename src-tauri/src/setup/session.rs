//! Backend-owned playback session persistence (`playback_session_state`) and versioned snapshots.

use crate::commands::playback::{ActiveRadioContext, RadioRuntimeState};
use audio_engine::AudioEngine;
use audio_engine::sync::LockExt;
use domain::queue::QueueItem;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use storage::Database;
use tracing::warn;

/// App setting key storing the JSON-encoded playback session snapshot in SQLite.
pub const SESSION_SETTING_KEY: &str = "playback_session_state";

/// Item ID reserved for the bundled sample/demo track when the user library is empty.
pub const DEFAULT_SAMPLE_ITEM_ID: &str = "default-sample-track-skrzydla-biale";

/// Minimum spacing between periodic background session writes during active playback.
const PERIODIC_SAVE_INTERVAL_MS: u64 = 5_000;

fn process_epoch() -> Instant {
    static START: OnceLock<Instant> = OnceLock::new();
    *START.get_or_init(Instant::now)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedRadioStation {
    pub id: Option<String>,
    pub name: Option<String>,
    #[serde(alias = "cover_url")]
    pub cover_url: Option<String>,
    #[serde(alias = "discord_cover_url")]
    pub discord_cover_url: Option<String>,
}

/// Persisted `playback_session_state` payload stored in SQLite (version 2, backwards compatible with v1).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SavedSessionState {
    #[serde(default)]
    pub version: Option<u32>,
    #[serde(default)]
    pub volume: Option<f64>,
    #[serde(default)]
    pub position_ms: Option<u64>,
    #[serde(default)]
    pub uri: Option<String>,
    #[serde(default)]
    pub queue_item_id: Option<String>,
    #[serde(default)]
    pub track_id: Option<i64>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub is_demo: Option<bool>,
    #[serde(default)]
    pub radio_station: Option<SavedRadioStation>,
}

/// Distinguishes persisted radio sessions from local/demo sessions so internet
/// streams are never replaced by the first library track on startup.
pub fn is_radio_session_state(session: &SavedSessionState, uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.starts_with("auralune-provider://") {
        return false;
    }
    trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || session.radio_station.is_some()
        || session.album.as_deref() == Some("Internet Radio")
}

/// Identifies whether `session` refers to the bundled demo sample track rather than user media.
///
/// Legacy v1 sessions lack `is_demo` and only match exact sample title/URI — an unindexed local
/// user file (`track_id: None`) is never treated as the demo track.
pub fn is_demo_session_state(session: &SavedSessionState, uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.starts_with("auralune-provider://") {
        return false;
    }
    match session.is_demo {
        Some(flag) => flag,
        None => {
            session.title.as_deref() == Some("Skrzydła Białe") || trimmed.contains("Skrzydła Białe")
        }
    }
}

/// Builds the restored radio `QueueItem` and `ActiveRadioContext` from a saved session.
pub fn restore_radio_session_item(
    session: &SavedSessionState,
    uri: &str,
) -> (QueueItem, ActiveRadioContext) {
    let clean_non_url = |opt: &Option<String>| {
        opt.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with("http://") && !s.starts_with("https://"))
            .map(str::to_string)
    };

    let station_name = session
        .radio_station
        .as_ref()
        .and_then(|r| clean_non_url(&r.name))
        .or_else(|| {
            clean_non_url(&session.artist).filter(|a| a != "Unknown Artist" && a != "Local File")
        })
        .or_else(|| clean_non_url(&session.title))
        .unwrap_or_else(|| "Internet Radio".to_string());

    let station_id = session
        .radio_station
        .as_ref()
        .and_then(|r| r.id.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("restored-radio")
        .to_string();

    let default_cover_url = session
        .radio_station
        .as_ref()
        .and_then(|r| r.cover_url.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let default_discord_cover_url = session
        .radio_station
        .as_ref()
        .and_then(|r| r.discord_cover_url.as_deref())
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
        .map(str::to_string);

    let queue_item = QueueItem {
        id: crate::commands::queue::new_queue_item_id("radio"),
        track_id: None,
        uri: uri.to_string(),
        title: station_name.clone(),
        artist: station_name.clone(),
        album: Some("Internet Radio".to_string()),
        duration_ms: 0,
    };

    let ctx = ActiveRadioContext {
        stream_id: crate::commands::playback::next_stream_id(),
        tag_seq: 0,
        station_id,
        station_name,
        stream_url: uri.to_string(),
        default_cover_url,
        default_discord_cover_url,
    };

    (queue_item, ctx)
}

/// Captures a v2 [`SavedSessionState`] snapshot from live engine and radio state.
/// Blocking: asks the engine for its position.
pub fn build_session_snapshot(
    engine: &AudioEngine,
    radio: Option<&ActiveRadioContext>,
) -> SavedSessionState {
    let item = engine.current_item();
    let current_uri = engine.current_uri();

    // Wait: during stem playback `current_uri` can be `stems://<id>` or `stemproject://<id>`,
    // whereas `item.uri` (or `engine.original_track_uri()`) holds the underlying replayable URI.
    let effective_uri = current_uri
        .as_deref()
        .filter(|u| !u.starts_with("stems://") && !u.starts_with("stemproject://"))
        .map(str::to_string)
        .or_else(|| item.as_ref().map(|i| i.uri.clone()))
        .or_else(|| engine.original_track_uri())
        .filter(|u| !u.trim().is_empty());

    let Some(uri) = effective_uri else {
        return SavedSessionState {
            version: Some(2),
            ..Default::default()
        };
    };

    let pos_ms = engine.position().map(|d| d.as_millis() as u64).unwrap_or(0);
    let dur_ms = engine
        .duration()
        .map(|d| d.as_millis() as u64)
        .filter(|&d| d > 0)
        .or_else(|| item.as_ref().map(|i| i.duration_ms))
        .unwrap_or(0);

    let is_demo = item
        .as_ref()
        .is_some_and(|i| i.id == DEFAULT_SAMPLE_ITEM_ID);

    let radio_station = radio
        .filter(|ctx| {
            ctx.stream_url == uri || item.as_ref().is_some_and(QueueItem::is_radio_station)
        })
        .map(|ctx| SavedRadioStation {
            id: (!ctx.station_id.is_empty()).then(|| ctx.station_id.clone()),
            name: (!ctx.station_name.is_empty()).then(|| ctx.station_name.clone()),
            cover_url: ctx.default_cover_url.clone(),
            discord_cover_url: ctx.default_discord_cover_url.clone(),
        });

    let clean_fallback_title = Path::new(&uri)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::to_string);

    SavedSessionState {
        version: Some(2),
        volume: Some(engine.volume().clamp(0.0, 1.0)),
        position_ms: Some(pos_ms),
        uri: Some(uri),
        queue_item_id: item.as_ref().map(|i| i.id.clone()),
        track_id: item.as_ref().and_then(|i| i.track_id),
        title: item
            .as_ref()
            .map(|i| i.title.clone())
            .or(clean_fallback_title),
        artist: item.as_ref().map(|i| i.artist.clone()),
        album: item.as_ref().and_then(|i| i.album.clone()),
        duration_ms: Some(dur_ms),
        is_demo: Some(is_demo),
        radio_station,
    }
}

/// Saves the current playback session synchronously (used by `shutdown::on_exit`).
pub fn save_session_sync(
    db: &Database,
    rt: &tokio::runtime::Runtime,
    engine: &AudioEngine,
    radio: &Mutex<RadioRuntimeState>,
) {
    let active_radio = radio.lock_safe().active.clone();
    let snapshot = build_session_snapshot(engine, active_radio.as_ref());
    if let Ok(json) = serde_json::to_string(&snapshot)
        && let Err(e) = rt.block_on(db.set_app_setting(SESSION_SETTING_KEY, &json))
    {
        warn!("Failed to persist playback session state on exit: {}", e);
    }
}

/// Debounced single-writer persisting `playback_session_state` to SQLite.
#[derive(Clone)]
pub struct SessionSaver {
    tx: Arc<tokio::sync::watch::Sender<u64>>,
    immediate: Arc<AtomicBool>,
    last_periodic_ms: Arc<AtomicU64>,
    /// Set by [`Self::close`]: no save is requested or written afterwards.
    closed: Arc<AtomicBool>,
    /// Held while the background task builds and writes a snapshot, so `close` can wait for it.
    write_gate: Arc<tokio::sync::Mutex<()>>,
}

impl SessionSaver {
    const QUICK_DEBOUNCE: Duration = Duration::from_millis(150);
    const PERIODIC_DEBOUNCE: Duration = Duration::from_millis(1500);

    pub fn spawn(
        rt: &tokio::runtime::Runtime,
        engine: Arc<AudioEngine>,
        db: Arc<Database>,
        radio: Arc<Mutex<RadioRuntimeState>>,
    ) -> Self {
        let (tx, mut rx) = tokio::sync::watch::channel(0u64);
        let immediate = Arc::new(AtomicBool::new(false));
        let immediate_bg = Arc::clone(&immediate);
        let last_periodic_ms = Arc::new(AtomicU64::new(0));
        let closed = Arc::new(AtomicBool::new(false));
        let write_gate = Arc::new(tokio::sync::Mutex::new(()));
        let closed_bg = Arc::clone(&closed);
        let write_gate_bg = Arc::clone(&write_gate);
        let _ = process_epoch();

        rt.spawn(async move {
            while rx.changed().await.is_ok() {
                let is_quick = immediate_bg.swap(false, Ordering::AcqRel);
                let delay = if is_quick {
                    Self::QUICK_DEBOUNCE
                } else {
                    Self::PERIODIC_DEBOUNCE
                };
                tokio::time::sleep(delay).await;
                rx.borrow_and_update();

                let _write = write_gate_bg.lock().await;
                if closed_bg.load(Ordering::Acquire) {
                    return;
                }
                let engine = Arc::clone(&engine);
                let radio = Arc::clone(&radio);
                let snapshot = tokio::task::spawn_blocking(move || {
                    let active_radio = radio.lock_safe().active.clone();
                    build_session_snapshot(&engine, active_radio.as_ref())
                })
                .await;
                let snapshot = match snapshot {
                    Ok(snapshot) => snapshot,
                    Err(e) => {
                        warn!("Failed to read the playback session state: {e}");
                        continue;
                    }
                };
                if let Ok(json) = serde_json::to_string(&snapshot)
                    && let Err(e) = db.set_app_setting(SESSION_SETTING_KEY, &json).await
                {
                    warn!("Failed to save playback session state: {}", e);
                }
            }
        });

        Self {
            tx: Arc::new(tx),
            immediate,
            last_periodic_ms,
            closed,
            write_gate,
        }
    }

    /// Stops all further saves and waits for one that is already writing. Call it before the
    /// final synchronous save on quit: a debounced save that fires afterwards would store the
    /// stopped engine (position 0) over it.
    pub async fn close(&self) {
        self.closed.store(true, Ordering::Release);
        drop(self.write_gate.lock().await);
    }

    /// Requests a quick-debounced save (track switch, seek, pause, stop, load).
    pub fn request_save(&self) {
        if self.closed.load(Ordering::Acquire) {
            return;
        }
        self.immediate.store(true, Ordering::Release);
        let now_ms = process_epoch().elapsed().as_millis() as u64;
        self.last_periodic_ms.store(now_ms, Ordering::Relaxed);
        self.tx.send_modify(|v| *v = v.wrapping_add(1));
    }

    /// Throttled periodic save during active playback (~every 5 s).
    pub fn request_periodic_save(&self) {
        if self.closed.load(Ordering::Acquire) {
            return;
        }
        let now_ms = process_epoch().elapsed().as_millis() as u64;
        let prev = self.last_periodic_ms.load(Ordering::Relaxed);
        if now_ms.saturating_sub(prev) < PERIODIC_SAVE_INTERVAL_MS {
            return;
        }
        if self
            .last_periodic_ms
            .compare_exchange(prev, now_ms, Ordering::Relaxed, Ordering::Relaxed)
            .is_ok()
        {
            self.tx.send_modify(|v| *v = v.wrapping_add(1));
        }
    }
}
