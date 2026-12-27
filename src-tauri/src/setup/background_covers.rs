//! High-confidence background album cover fetcher.
//!
//! Runs after start-up (delayed 4 s) and whenever library scans index new tracks.
//! Picks covers only when [`CoverArtArchiveClient::find_high_confidence_cover`] clears
//! `BACKGROUND_AUTO_ACCEPT_SCORE` (90+) with homonym/tracklist safeguards, and never overwrites
//! user-selected or locally discovered covers (`update_album_cover_if_missing`).

use crate::AppState;
use crate::clock::unix_secs;
use crate::commands::metadata::sync_cover_to_discord_cache;
use audio_engine::sync::LockExt;
use metadata::CoverArtArchiveClient;
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tracing::{debug, info, warn};

/// Event emitted to the frontend whenever a background cover fetch populates an album cover.
pub const ALBUM_COVER_UPDATED_EVENT: &str = "auralune://album-cover-updated";

/// Event emitted with running state and `processed / total` counts for background cover sync.
pub const COVER_SYNC_PROGRESS_EVENT: &str = "auralune://cover-sync-progress";

/// Setting key controlling automatic background cover fetching (`"false"` disables it).
pub const SETTING_AUTO_FETCH_COVERS_BG: &str = "auto_fetch_covers_bg";

const STARTUP_DELAY: Duration = Duration::from_secs(4);
/// Pause after an album that sent a request, so that a long pass does not flood the stores.
const INTER_ALBUM_DELAY: Duration = Duration::from_millis(150);
/// Shortest time between two progress events of a pass. Albums that need no request take next to
/// no time, and every event makes the UI render.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(150);
const RETRY_NOT_FOUND_SECS: i64 = 7 * 24 * 60 * 60;
const RETRY_ERROR_SECS: i64 = 60 * 60;

/// Albums in a row that no store answered about, after which an unforced pass gives up.
const MAX_UNANSWERED_ALBUMS: usize = 3;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoverSyncProgress {
    pub running: bool,
    pub processed: usize,
    pub total: usize,
}

/// Shared coordination state for background album cover synchronization.
#[derive(Default)]
pub struct CoverSyncState {
    pub notify: tokio::sync::Notify,
    pub force_run: std::sync::atomic::AtomicBool,
    pub active: std::sync::atomic::AtomicBool,
    pub progress: std::sync::Mutex<CoverSyncProgress>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoverSyncDispatchResult {
    pub started: bool,
    pub already_running: bool,
    pub progress: CoverSyncProgress,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumCoverUpdatedPayload {
    pub album_id: i64,
    pub cover_path: String,
    pub release_mbid: Option<String>,
}

struct ActiveWorkerGuard<'a>(&'a std::sync::atomic::AtomicBool);

impl Drop for ActiveWorkerGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// Holds back progress events that follow the last one too closely.
#[derive(Default)]
struct ProgressPace {
    last_sent: Option<Instant>,
}

impl ProgressPace {
    /// Whether to send an event now. The caller sends it when told so.
    fn is_due(&mut self, now: Instant) -> bool {
        let due = self
            .last_sent
            .is_none_or(|last| now.duration_since(last) >= PROGRESS_INTERVAL);
        if due {
            self.last_sent = Some(now);
        }
        due
    }
}

/// Notices during a pass that the stores cannot be reached.
#[derive(Default)]
struct UnansweredAlbums {
    in_a_row: usize,
}

impl UnansweredAlbums {
    /// Takes in the requests made for one album. True once there is no point in going on.
    fn note(&mut self, stores: &CoverArtArchiveClient) -> bool {
        if stores.went_unanswered() {
            self.in_a_row += 1;
        } else if stores.sent_requests() > 0 {
            self.in_a_row = 0;
        }
        self.in_a_row >= MAX_UNANSWERED_ALBUMS
    }
}

/// How to record an album without a cover. `stores` counts only the requests made for it.
fn miss_status(stores: &CoverArtArchiveClient, title: &str, artist: &str) -> &'static str {
    if stores.went_unanswered() {
        return "error";
    }
    if metadata::cover_query::is_ambiguity_prone(title, artist) {
        return "ambiguous";
    }
    "not_found"
}

pub fn current_cover_sync_progress(state: &AppState) -> CoverSyncProgress {
    state.jobs.cover_sync.progress.lock_safe().clone()
}

fn store_cover_sync_progress(state: &AppState, progress: CoverSyncProgress) {
    *state.jobs.cover_sync.progress.lock_safe() = progress;
}

fn publish_cover_sync_progress(app: &AppHandle, state: &AppState, progress: CoverSyncProgress) {
    store_cover_sync_progress(state, progress.clone());
    let _ = app.emit(COVER_SYNC_PROGRESS_EVENT, progress);
}

/// Dispatches a forced background cover pass unless one is already active.
pub async fn try_dispatch_background_cover_sync(
    app: &AppHandle,
    state: &AppState,
) -> CoverSyncDispatchResult {
    if state
        .jobs
        .cover_sync
        .active
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return CoverSyncDispatchResult {
            started: false,
            already_running: true,
            progress: current_cover_sync_progress(state),
        };
    }

    let album_ids = state
        .db
        .list_album_ids_needing_background_cover(true, 0, 0)
        .await
        .unwrap_or_default();

    if album_ids.is_empty() {
        let progress = CoverSyncProgress {
            running: false,
            processed: 0,
            total: 0,
        };
        publish_cover_sync_progress(app, state, progress.clone());
        state.jobs.cover_sync.active.store(false, Ordering::Release);
        return CoverSyncDispatchResult {
            started: false,
            already_running: false,
            progress,
        };
    }

    let progress = CoverSyncProgress {
        running: true,
        processed: 0,
        total: album_ids.len(),
    };
    publish_cover_sync_progress(app, state, progress.clone());
    state
        .jobs
        .cover_sync
        .force_run
        .store(true, Ordering::Release);
    state.jobs.cover_sync.notify.notify_one();

    CoverSyncDispatchResult {
        started: true,
        already_running: false,
        progress,
    }
}

fn is_background_fetch_enabled(state: &AppState) -> bool {
    state.settings.auto_fetch_covers.load(Ordering::Relaxed)
}

/// Starts the background cover worker loop inside `state.rt`. Called once from `app_init`.
pub fn spawn_background_cover_worker(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>().map(|s| s.inner().clone()) else {
        warn!("Background cover worker: AppState unavailable");
        return;
    };
    let rt = state.rt.clone();
    rt.spawn(async move {
        tokio::select! {
            _ = tokio::time::sleep(STARTUP_DELAY) => {}
            _ = state.jobs.cover_sync.notify.notified() => {}
        }
        loop {
            let forced = state
                .jobs
                .cover_sync
                .force_run
                .swap(false, Ordering::AcqRel);
            if forced || is_background_fetch_enabled(&state) {
                let claimed = forced
                    || state
                        .jobs
                        .cover_sync
                        .active
                        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                        .is_ok();
                if claimed {
                    let _guard = ActiveWorkerGuard(&state.jobs.cover_sync.active);
                    run_pending_cover_pass(&app, &state, forced).await;
                }
            }
            state.jobs.cover_sync.notify.notified().await;
        }
    });
}

async fn run_pending_cover_pass(app: &AppHandle, state: &AppState, forced: bool) {
    let now = unix_secs();
    let album_ids = match state
        .db
        .list_album_ids_needing_background_cover(
            forced,
            now.saturating_sub(RETRY_NOT_FOUND_SECS),
            now.saturating_sub(RETRY_ERROR_SECS),
        )
        .await
    {
        Ok(ids) => ids,
        Err(e) => {
            warn!("Background cover query failed: {e}");
            publish_cover_sync_progress(app, state, CoverSyncProgress::default());
            return;
        }
    };
    if album_ids.is_empty() {
        publish_cover_sync_progress(app, state, CoverSyncProgress::default());
        return;
    }

    let total = album_ids.len();
    let mut processed = 0usize;
    let mut pace = ProgressPace::default();
    let mut unanswered = UnansweredAlbums::default();
    let mut report = |processed: usize| {
        let progress = CoverSyncProgress {
            running: true,
            processed,
            total,
        };
        if pace.is_due(Instant::now()) {
            publish_cover_sync_progress(app, state, progress);
        } else {
            store_cover_sync_progress(state, progress);
        }
    };
    report(processed);

    debug!("Background cover worker: inspecting {total} albums lacking covers");
    for album_id in album_ids {
        if !forced && !is_background_fetch_enabled(state) {
            break;
        }
        // Counts only the requests for this album, not those of a search in the UI.
        let stores = state.cover_archive.counting_own_answers();
        if let Ok(Some(item)) = state.db.get_album_cover_context(album_id).await {
            process_one_album(app, state, &stores, item).await;
        }
        processed += 1;
        report(processed);
        if unanswered.note(&stores) && !forced {
            info!("Background cover pass stopped: the cover stores do not answer");
            break;
        }
        if processed < total && stores.sent_requests() > 0 {
            tokio::time::sleep(INTER_ALBUM_DELAY).await;
        }
    }

    publish_cover_sync_progress(
        app,
        state,
        CoverSyncProgress {
            running: false,
            processed,
            total,
        },
    );
}

async fn process_one_album(
    app: &AppHandle,
    state: &AppState,
    stores: &CoverArtArchiveClient,
    item: storage::AlbumCoverLookupContext,
) {
    let ctx = crate::commands::metadata::album_lookup_context_from_storage(&item);
    let album = &item.album;
    let now = unix_secs();

    // 1. If the file tags (or a split sibling of this album) already carry a MusicBrainz Release ID,
    //    fetch Cover Art Archive first.
    if let Some(mbid) = item
        .release_mbid
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        && let Ok(path) = stores.fetch_and_cache_cover(mbid).await
    {
        let public_url = format!("https://coverartarchive.org/release/{mbid}/front-500");
        persist_and_emit(
            app,
            state,
            album,
            path,
            Some(mbid.to_string()),
            Some(public_url),
        )
        .await;
        return;
    }

    // 2. Otherwise require high-confidence metadata match (`>= BACKGROUND_AUTO_ACCEPT_SCORE`).
    let Some(cand) = stores
        .find_high_confidence_cover(&album.title, &album.album_artist, &ctx, Some(&state.mb))
        .await
    else {
        let status = miss_status(stores, &album.title, &album.album_artist);
        let _ = state
            .db
            .record_cover_lookup_attempt(album.id, status, now, None)
            .await;
        return;
    };

    match stores
        .download_cover_from_url(&cand.full_url, &format!("album_{}", album.id))
        .await
    {
        Ok(path) => {
            persist_and_emit(
                app,
                state,
                album,
                path,
                cand.release_mbid,
                Some(cand.full_url),
            )
            .await;
        }
        Err(e) => {
            warn!(
                "Background cover download failed for album #{}: {e}",
                album.id
            );
            let _ = state
                .db
                .record_cover_lookup_attempt(album.id, "error", now, Some(&e.to_string()))
                .await;
        }
    }
}

async fn persist_and_emit(
    app: &AppHandle,
    state: &AppState,
    album: &storage::AlbumRecord,
    disk_path: std::path::PathBuf,
    release_mbid: Option<String>,
    remote_url: Option<String>,
) {
    let album_id = album.id;
    let path_str = disk_path.to_string_lossy().to_string();
    let updated = match state
        .db
        .update_album_cover_if_missing(album_id, &path_str, release_mbid.as_deref())
        .await
    {
        Ok(u) => u,
        Err(e) => {
            warn!("Failed to store background cover for album #{album_id}: {e}");
            return;
        }
    };
    if !updated {
        return;
    }

    if let Some(url) = remote_url {
        let _ = state
            .db
            .set_album_remote_cover_url(album_id, Some(&url))
            .await;
        // It asks the engine and writes to Discord's socket, so it stays off the async threads.
        let (state, artist, title) = (
            state.clone(),
            album.album_artist.clone(),
            album.title.clone(),
        );
        let synced = tokio::task::spawn_blocking(move || {
            sync_cover_to_discord_cache(&state, Some(album_id), Some(&artist), Some(&title), &url);
        });
        if let Err(e) = synced.await {
            warn!("Failed to pass the cover of album #{album_id} to Discord: {e}");
        }
    }

    if let Some(cover_path) = state.cover_versions.url_opt(album_id, Some(&path_str)) {
        info!(
            "Background cover fetched for album #{album_id} ('{}')",
            album.title
        );
        let _ = app.emit(
            ALBUM_COVER_UPDATED_EVENT,
            AlbumCoverUpdatedPayload {
                album_id,
                cover_path,
                release_mbid,
            },
        );
    }
}

#[cfg(test)]
#[path = "background_covers_test.rs"]
mod tests;
