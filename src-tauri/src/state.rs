//! The state shared by the commands and the background tasks.
//!
//! [`AppState`] is one `Arc`: cloning it for a task costs a single reference count. A field is
//! wrapped in its own `Arc` only where something outlives or is handed out without the whole state.

use crate::commands::audio_report::AudioReportState;
use crate::commands::error::CommandError;
use crate::commands::integrations::search::PlayingUri;

use crate::commands::library_refresh::LibraryJobState;
use crate::commands::playback::{
    DiscordCoverCache, MprisVolumeCoalescer, PlaybackStatusDto, RadioRuntimeState,
};
use crate::commands::queue::QueueSaver;
use crate::commands::system_icons::normalize_icon_style;
use crate::commands::waveform::WaveformCacheState;
use crate::commands::ytdlp_downloads::YtDlpDownloadManager;
use crate::media_protocol::CoverVersions;
use crate::setup::app_init::{
    AUTOPLAY_SETTING, DESKTOP_NOTIFICATIONS_SETTING, LISTENING_HISTORY_SETTING,
};
use crate::setup::background_covers::{CoverSyncState, SETTING_AUTO_FETCH_COVERS_BG};
use crate::setup::session::SessionSaver;
use crate::setup::sound_analysis::SoundAnalysis;
use crate::setup::sound_profiles::SoundProfiles;
use crate::setup::tempo_analysis::TempoAnalysis;
use crate::setup::text_encoder::TextEncoderCache;
use crate::setup::window_activity::WindowActivityState;
use audio_engine::AudioEngine;
use audio_engine::sync::RwLockExt;
use desktop_integration::{ControlIpcServer, DiscordRpcController, MediaControls};
use downloads::DownloadManager;
use library::LibraryScanner;
use metadata::autoeq::AutoEqCatalogClient;
use metadata::{
    AcoustidClient, CoverArtArchiveClient, LastFmClient, ListenBrainzClient, MusicBrainzClient,
};
use providers::youtube::innertube::InnerTubeClient;
use providers::{ProviderRegistry, ProviderTrackMeta};
use std::collections::HashMap;
use std::ops::Deref;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;
use storage::Database;
use tokio::sync::watch;

/// How long a request for a provider waits for the sign-ins to be read at startup.
const PROVIDERS_READY_TIMEOUT: Duration = Duration::from_secs(10);

/// Setting that keeps the app in the tray when its window is closed (on unless set to "false").
const CLOSE_TO_TRAY_SETTING: &str = "close_to_tray";
/// Setting that holds the chosen app icon.
pub const APP_ICON_STYLE_SETTING: &str = "app_icon_style";

/// Handle to the shared app state; cheap to clone.
#[derive(Clone)]
pub struct AppState(Arc<AppStateInner>);

impl AppState {
    pub fn new(inner: AppStateInner) -> Self {
        Self(Arc::new(inner))
    }

    /// Runs a command that may wait for an engine lock on a blocking thread, one at a time in the
    /// order they arrived: of two quick changes to a slider, the later one must win.
    pub async fn run_in_order<T: Send + 'static>(
        &self,
        job: impl FnOnce(&AppState) -> T + Send + 'static,
    ) -> Result<T, CommandError> {
        let state = self.clone();
        Ok(run_in_turn(&self.command_turn, move || job(&state)).await?)
    }

    /// [`Self::run_in_order`] for a job that can fail.
    pub async fn try_in_order<T, E>(
        &self,
        job: impl FnOnce(&AppState) -> Result<T, E> + Send + 'static,
    ) -> Result<T, CommandError>
    where
        T: Send + 'static,
        E: Into<CommandError> + Send + 'static,
    {
        self.run_in_order(job).await?.map_err(Into::into)
    }

    /// Runs a job that sleeps, decodes or waits for the engine on a blocking thread.
    pub async fn run_blocking<T: Send + 'static>(
        &self,
        job: impl FnOnce(&AppState) -> T + Send + 'static,
    ) -> Result<T, CommandError> {
        let state = self.clone();
        Ok(tokio::task::spawn_blocking(move || job(&state)).await?)
    }

    /// [`Self::run_blocking`] for a job that can fail.
    pub async fn try_blocking<T, E>(
        &self,
        job: impl FnOnce(&AppState) -> Result<T, E> + Send + 'static,
    ) -> Result<T, CommandError>
    where
        T: Send + 'static,
        E: Into<CommandError> + Send + 'static,
    {
        self.run_blocking(job).await?.map_err(Into::into)
    }
}

/// Runs `job` on a blocking thread when it gets `turn`, which callers get in the order they asked.
pub async fn run_in_turn<T: Send + 'static>(
    turn: &tokio::sync::Mutex<()>,
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, tokio::task::JoinError> {
    let _turn = turn.lock().await;
    tokio::task::spawn_blocking(job).await
}

impl Deref for AppState {
    type Target = AppStateInner;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

pub struct AppStateInner {
    /// Held by the command that runs now, see [`AppState::run_in_order`].
    pub command_turn: tokio::sync::Mutex<()>,
    pub engine: Arc<AudioEngine>,
    pub db: Arc<Database>,
    pub scanner: Arc<LibraryScanner>,
    pub rt: Arc<tokio::runtime::Runtime>,
    pub mb: Arc<MusicBrainzClient>,
    pub cover_archive: Arc<CoverArtArchiveClient>,
    /// Online AutoEQ catalog (index and profile downloads, disk cache).
    pub autoeq: AutoEqCatalogClient,
    pub listenbrainz: ListenBrainzClient,
    pub lastfm: LastFmClient,
    pub acoustid: AcoustidClient,
    pub downloads: DownloadManager,
    /// Consolidated radio stream context, ICY tag, and resolved online cover.
    pub radio: Arc<Mutex<RadioRuntimeState>>,
    /// The last playback status computed by the ticker (`setup::playback_ticker`).
    pub last_status: RwLock<Option<Arc<PlaybackStatusDto>>>,
    /// Settings read on hot paths, mirrored from the database.
    pub settings: SettingsCache,
    /// Media keys, Discord and the control socket.
    pub integrations: MediaIntegrations,
    /// Long-running work on the library, one of each at a time.
    pub jobs: LibraryJobs,
    /// Streaming and self-hosted sources.
    pub providers: ProviderRuntime,
    /// Analyses the library's sound in the background (see `setup::sound_analysis`).
    pub sound_analysis: Arc<SoundAnalysis>,
    /// Finds missing tempos and keys in the background (see `setup::tempo_analysis`).
    pub tempo_analysis: Arc<TempoAnalysis>,
    /// The text model of described playlists, loaded while in use.
    pub text_encoder: Arc<TextEncoderCache>,
    /// Builds the album cover URLs.
    pub cover_versions: CoverVersions,
    /// Whether the main window has already been revealed to the Wayland compositor.
    /// Set to `true` on first `reveal_main_window` call or by the safety timer.
    pub window_revealed: AtomicBool,
    /// How much of the main window can be seen: paces the ticker's events and the visuals.
    pub window_activity: WindowActivityState,
    /// The only writer of the queue state (see `persist_queue_state`).
    pub queue_saver: QueueSaver,
    /// The only writer of `playback_session_state`.
    pub session_saver: SessionSaver,
    /// Loads and saves the sound of each output device.
    pub sound_profiles: SoundProfiles,
    /// Shared per-instance in-flight waveform decode deduplication and non-library memory cache.
    pub waveform_cache: Arc<WaveformCacheState>,
    /// The latest audio reports, and the one being made.
    pub audio_reports: AudioReportState,
    /// FIFO queue manager for background yt-dlp audio downloads.
    pub ytdlp_downloads: Arc<YtDlpDownloadManager>,
}

/// Settings that are read on every tick or on the main thread, so never from the database there.
pub struct SettingsCache {
    /// `close_to_tray`: read when the window closes, where nothing may block.
    pub close_to_tray: AtomicBool,
    /// `listening_history_enabled`: read every tick.
    pub listening_history: AtomicBool,
    /// `desktop_notifications_enabled`: checked before spawning `notify-send`.
    pub desktop_notifications: AtomicBool,
    /// `autoplay_enabled`: read every tick and on every "Next".
    pub autoplay: Arc<AtomicBool>,
    /// `auto_fetch_covers_bg`: read before every album of a background cover pass.
    pub auto_fetch_covers: AtomicBool,
    /// `app_icon_style`: `"lineout"` or `"classic"`.
    pub icon_style: RwLock<String>,
}

/// A switch that is on unless it was set to "false".
pub(crate) fn on_by_default(settings: &HashMap<String, String>, key: &str) -> bool {
    settings.get(key).is_none_or(|value| value != "false")
}

impl SettingsCache {
    pub fn from_settings(settings: &HashMap<String, String>) -> Self {
        let is_on = |key| AtomicBool::new(on_by_default(settings, key));
        let icon_style = settings
            .get(APP_ICON_STYLE_SETTING)
            .map_or("lineout", String::as_str);
        Self {
            close_to_tray: is_on(CLOSE_TO_TRAY_SETTING),
            listening_history: is_on(LISTENING_HISTORY_SETTING),
            desktop_notifications: is_on(DESKTOP_NOTIFICATIONS_SETTING),
            autoplay: Arc::new(is_on(AUTOPLAY_SETTING)),
            auto_fetch_covers: is_on(SETTING_AUTO_FETCH_COVERS_BG),
            icon_style: RwLock::new(normalize_icon_style(icon_style).to_string()),
        }
    }
}

pub struct MediaIntegrations {
    pub media_controls: Arc<dyn MediaControls>,
    pub discord_rpc: Option<Arc<DiscordRpcController>>,
    /// Bounded cover-URL + temporary-miss cache for Discord Rich Presence.
    pub discord_covers: Arc<RwLock<DiscordCoverCache>>,
    pub control_ipc: Option<Arc<ControlIpcServer>>,
    /// Coalesces rapid MPRIS volume updates to <= 10 Hz.
    pub mpris_volume: Arc<MprisVolumeCoalescer>,
    /// Counts the metadata updates, so slow work of an older one can tell that it is out of date.
    pub metadata_seq: AtomicU64,
}

impl MediaIntegrations {
    /// Starts a metadata update and returns its number.
    pub fn next_metadata_seq(&self) -> u64 {
        self.metadata_seq.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// Whether no newer metadata update has started.
    pub fn is_latest_metadata(&self, seq: u64) -> bool {
        self.metadata_seq.load(Ordering::Relaxed) == seq
    }
}

#[derive(Default)]
pub struct LibraryJobs {
    /// Background album cover synchronization worker state & progress.
    pub cover_sync: CoverSyncState,
    /// How many songs the tag refresh of this start read again, once it is done.
    pub tag_refresh: tokio::sync::OnceCell<usize>,
    /// One library-wide job at a time (refresh, regrouping) and the last refresh progress.
    pub library: Arc<LibraryJobState>,
    /// Wakes the folder watcher after the music folders or its setting changed.
    pub watched_folders_changed: tokio::sync::Notify,
}

pub struct ProviderRuntime {
    /// YouTube Music, Navidrome and Jellyfin. Empty until [`Self::mark_ready`]; read it through
    /// [`Self::ready_registry`], which waits for that.
    pub registry: RwLock<Arc<ProviderRegistry>>,
    /// Currently selected provider ID for the Search tab.
    pub active: RwLock<String>,
    /// User-enabled provider IDs shown in the Search dropdown (`youtube`, `navidrome`, `jellyfin`).
    pub enabled: RwLock<Vec<String>>,
    /// Maps `auralune-provider://...` URIs to cover art URLs for the active queue.
    pub covers: RwLock<HashMap<String, String>>,
    /// Cached & asynchronously enriched metadata / quality pills for remote provider items.
    pub track_meta: RwLock<HashMap<String, ProviderTrackMeta>>,
    /// The track playing now, for the providers' cache prune.
    pub playing_uri: PlayingUri,
    /// Held while the enabled or active provider or a sign-in changes.
    pub settings_lock: tokio::sync::Mutex<()>,
    /// Persistent app data root for provider audio/metadata/artwork caching.
    pub data_dir: PathBuf,
    /// Shared InnerTube client preserving Guest `VisitorData` + API key bootstrap across reloads.
    pub youtube_innertube: Arc<InnerTubeClient>,
    /// Live mirror of `provider_cache_enabled` (read by media protocol & enrichment without DB hits).
    pub cache_enabled: AtomicBool,
    /// Live mirror of `provider_cache_max_mb` (used by background cache pruning).
    pub cache_max_mb: AtomicU64,
    /// AppHandle hook so background provider enrichment can emit UI update events.
    pub events: OnceLock<tauri::AppHandle>,
    ready: watch::Sender<bool>,
}

impl ProviderRuntime {
    /// The providers before their sign-ins have been read (see `search::start_providers`).
    pub fn new(settings: &HashMap<String, String>, data_dir: PathBuf) -> Self {
        let (cache_enabled, cache_max_mb) =
            crate::commands::integrations::search::cache_meta::parse_cache_policy(settings);
        Self {
            registry: RwLock::new(Arc::new(ProviderRegistry::new())),
            active: RwLock::new(providers::DEFAULT_PROVIDER_ID.to_string()),
            enabled: RwLock::new(vec![providers::DEFAULT_PROVIDER_ID.to_string()]),
            covers: RwLock::default(),
            track_meta: RwLock::default(),
            playing_uri: PlayingUri::default(),
            settings_lock: tokio::sync::Mutex::default(),
            data_dir,
            youtube_innertube: Arc::new(InnerTubeClient::new()),
            cache_enabled: AtomicBool::new(cache_enabled),
            cache_max_mb: AtomicU64::new(cache_max_mb),
            events: OnceLock::new(),
            ready: watch::Sender::new(false),
        }
    }

    /// Lets the requests waiting in [`Self::wait_ready`] through.
    pub fn mark_ready(&self) {
        self.ready.send_replace(true);
    }

    /// Waits until the registry holds the providers. Gives up after a while, so that a request
    /// fails with "unknown provider" rather than never.
    pub async fn wait_ready(&self) {
        let mut ready = self.ready.subscribe();
        let outcome =
            tokio::time::timeout(PROVIDERS_READY_TIMEOUT, ready.wait_for(|ready| *ready)).await;
        if outcome.is_err() {
            tracing::warn!("The providers are still not ready; going on without them");
        }
    }

    /// The providers, once startup has read their sign-ins (see [`Self::wait_ready`]).
    pub async fn ready_registry(&self) -> Arc<ProviderRegistry> {
        self.wait_ready().await;
        Arc::clone(&self.registry.read_safe())
    }
}
