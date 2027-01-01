//! Backend-owned playback session persistence (`playback_session_state`) and versioned snapshots.

use crate::commands::playback::{ActiveRadioContext, RadioRuntimeState};
use audio_engine::AudioEngine;
use audio_engine::sync::LockExt;
use domain::queue::QueueItem;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use storage::Database;
use tracing::warn;

/// App setting key storing the JSON-encoded playback session snapshot in SQLite.
pub const SESSION_SETTING_KEY: &str = "playback_session_state";

/// Item ID reserved for the bundled sample/demo track when the user library is empty.
pub const DEFAULT_SAMPLE_ITEM_ID: &str = "default-sample-track-skrzydla-biale";

/// Minimum spacing between periodic background session writes during active playback.
const PERIODIC_SAVE_INTERVAL: Duration = Duration::from_secs(5);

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
    pub version: Option<u32>,
    pub volume: Option<f64>,
    pub position_ms: Option<u64>,
    pub uri: Option<String>,
    pub queue_item_id: Option<String>,
    pub track_id: Option<i64>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub is_demo: Option<bool>,
    pub radio_station: Option<SavedRadioStation>,
}

fn is_web_address(text: &str) -> bool {
    text.starts_with("http://") || text.starts_with("https://")
}

/// Text that says something, without the blanks around it.
fn trimmed(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|text| !text.is_empty())
}

/// Distinguishes persisted radio sessions from local/demo sessions so internet
/// streams are never replaced by the first library track on startup.
pub fn is_radio_session_state(session: &SavedSessionState, uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.starts_with("auralune-provider://") {
        return false;
    }
    is_web_address(trimmed)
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
    let plain_name = |name: &Option<String>| {
        let name = trimmed(name.as_deref()).filter(|name| !is_web_address(name))?;
        Some(name.to_string())
    };
    let station = session.radio_station.clone().unwrap_or_default();
    let station_name = plain_name(&station.name)
        .or_else(|| {
            plain_name(&session.artist).filter(|a| a != "Unknown Artist" && a != "Local File")
        })
        .or_else(|| plain_name(&session.title))
        .unwrap_or_else(|| "Internet Radio".to_string());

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
        station_id: trimmed(station.id.as_deref())
            .unwrap_or("restored-radio")
            .to_string(),
        station_name,
        stream_url: uri.to_string(),
        default_cover_url: trimmed(station.cover_url.as_deref()).map(str::to_string),
        default_discord_cover_url: trimmed(station.discord_cover_url.as_deref())
            .filter(|url| is_web_address(url))
            .map(str::to_string),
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
    // During stem playback `current_uri` can be `stems://<id>` or `stemproject://<id>`, whereas
    // `item.uri` (or `engine.original_track_uri()`) holds the underlying replayable URI.
    let uri = engine
        .current_uri()
        .filter(|u| !u.starts_with("stems://") && !u.starts_with("stemproject://"))
        .or_else(|| item.as_ref().map(|i| i.uri.clone()))
        .or_else(|| engine.original_track_uri())
        .filter(|u| !u.trim().is_empty());
    let Some(uri) = uri else {
        return SavedSessionState {
            version: Some(2),
            ..Default::default()
        };
    };

    let duration_ms = engine
        .duration()
        .map(|d| d.as_millis() as u64)
        .filter(|&d| d > 0)
        .or_else(|| item.as_ref().map(|i| i.duration_ms));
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
    let snapshot = SavedSessionState {
        version: Some(2),
        volume: Some(engine.volume().clamp(0.0, 1.0)),
        position_ms: Some(engine.position().map_or(0, |d| d.as_millis() as u64)),
        duration_ms: Some(duration_ms.unwrap_or(0)),
        is_demo: Some(false),
        radio_station,
        ..Default::default()
    };
    let Some(item) = item else {
        let file_name = Path::new(&uri).file_stem().and_then(|s| s.to_str());
        return SavedSessionState {
            title: file_name.map(str::to_string),
            uri: Some(uri),
            ..snapshot
        };
    };
    SavedSessionState {
        uri: Some(uri),
        is_demo: Some(item.id == DEFAULT_SAMPLE_ITEM_ID),
        queue_item_id: Some(item.id),
        track_id: item.track_id,
        title: Some(item.title),
        artist: Some(item.artist),
        album: item.album,
        ..snapshot
    }
}

/// Saves the current playback session.
pub async fn save_session(
    db: &Database,
    engine: &Arc<AudioEngine>,
    radio: &Arc<Mutex<RadioRuntimeState>>,
) {
    let (engine, radio) = (Arc::clone(engine), Arc::clone(radio));
    let snapshot = tokio::task::spawn_blocking(move || {
        let active_radio = radio.lock_safe().active.clone();
        build_session_snapshot(&engine, active_radio.as_ref())
    })
    .await;
    let snapshot = match snapshot {
        Ok(snapshot) => snapshot,
        Err(e) => {
            warn!("Failed to read the playback session state: {e}");
            return;
        }
    };
    if let Ok(json) = serde_json::to_string(&snapshot)
        && let Err(e) = db.set_app_setting(SESSION_SETTING_KEY, &json).await
    {
        warn!("Failed to save playback session state: {e}");
    }
}

/// Debounced single-writer persisting `playback_session_state` to SQLite.
#[derive(Clone)]
pub struct SessionSaver {
    requests: tokio::sync::watch::Sender<()>,
    shared: Arc<SaverState>,
}

struct SaverState {
    /// The next save was asked for by a change, not by the clock.
    is_quick: AtomicBool,
    last_request: Mutex<Instant>,
    /// Set by [`SessionSaver::close`]: nothing is written afterwards.
    closed: AtomicBool,
    /// Held while the background task builds and writes a snapshot, so `close` can wait for it.
    write_gate: tokio::sync::Mutex<()>,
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
        let (requests, mut requested) = tokio::sync::watch::channel(());
        let shared = Arc::new(SaverState {
            is_quick: AtomicBool::new(false),
            last_request: Mutex::new(Instant::now()),
            closed: AtomicBool::new(false),
            write_gate: tokio::sync::Mutex::new(()),
        });
        let saver = Arc::clone(&shared);
        rt.spawn(async move {
            while requested.changed().await.is_ok() {
                let delay = if saver.is_quick.swap(false, Ordering::AcqRel) {
                    Self::QUICK_DEBOUNCE
                } else {
                    Self::PERIODIC_DEBOUNCE
                };
                tokio::time::sleep(delay).await;
                requested.borrow_and_update();

                let _write = saver.write_gate.lock().await;
                if saver.closed.load(Ordering::Acquire) {
                    return;
                }
                save_session(&db, &engine, &radio).await;
            }
        });
        Self { requests, shared }
    }

    /// Stops all further saves and waits for one that is already writing. Call it before the
    /// final save on quit: a debounced save that fires afterwards would store the stopped engine
    /// (position 0) over it.
    pub async fn close(&self) {
        self.shared.closed.store(true, Ordering::Release);
        drop(self.shared.write_gate.lock().await);
    }

    /// Requests a quick-debounced save (track switch, seek, pause, stop, load).
    pub fn request_save(&self) {
        self.shared.is_quick.store(true, Ordering::Release);
        *self.shared.last_request.lock_safe() = Instant::now();
        self.requests.send_replace(());
    }

    /// Throttled periodic save during active playback (~every 5 s).
    pub fn request_periodic_save(&self) {
        let mut last_request = self.shared.last_request.lock_safe();
        if last_request.elapsed() >= PERIODIC_SAVE_INTERVAL {
            *last_request = Instant::now();
            self.requests.send_replace(());
        }
    }
}
