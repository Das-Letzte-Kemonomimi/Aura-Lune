//! Autoplay: when the queue runs out, similar library tracks are appended to it.
//!
//! It runs in the backend, so it also works while the window is hidden in the tray:
//! - [`super::playback_ticker`] calls [`AutoplayFiller::on_tick`], which fills the queue in the
//!   background during the last [`AUTOPLAY_LEAD_MS`] of the final track; the engine's normal EOS
//!   path (crossfade, play events) then moves on,
//! - the engine's before-next hook ([`install_next_hook`]) fills it first when "Next" is asked on
//!   the final track, whatever asked: UI, tray, MPRIS or the control socket.

use crate::commands::playback::PlaybackStatusDto;
use crate::commands::queue::{new_queue_item_id, QueueSaver};
use crate::AppState;
use audio_engine::AudioEngine;
use domain::autoplay::{rank_candidates, AutoplayCandidate, AutoplaySeed};
use domain::queue::{PlaybackQueue, QueueItem};
use domain::PlaybackState;
use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use storage::{Database, StorageError, TrackRecord};
use tracing::{info, warn};

/// How long before the end of the final track the queue is filled.
pub const AUTOPLAY_LEAD_MS: u64 = 20_000;
/// Tracks appended at a time.
pub const AUTOPLAY_BATCH: usize = 5;
/// Tracks at the end of the queue that describe what is being listened to.
const SEED_TRACKS: usize = 5;
/// Similar tracks loaded for ranking.
const CANDIDATE_LIMIT: i64 = 300;
/// Tracks played within this window are only picked when nothing else matches.
const RECENTLY_PLAYED_SECS: i64 = 3 * 60 * 60;
/// Skips within this window push a track down the ranking.
const RECENT_SKIP_SECS: i64 = 7 * 24 * 60 * 60;
/// The longest "Next" waits for the picks before moving without them.
const NEXT_FILL_TIMEOUT: Duration = Duration::from_secs(3);

/// Decides when the ticker fills the queue, once per approach to the end of a track.
#[derive(Debug, Default)]
pub struct AutoplayFiller {
    filled_item: Option<String>,
}

impl AutoplayFiller {
    /// Whether to fill now. `audible_end_ms` is where trailing silence is skipped, if it is.
    pub fn should_fill(
        &mut self,
        status: &PlaybackStatusDto,
        audible_end_ms: Option<u64>,
        enabled: bool,
        queue_at_end: bool,
    ) -> bool {
        let Some(item) = status.current_track.as_ref() else {
            self.filled_item = None;
            return false;
        };
        let duration_ms = status.duration_ms.unwrap_or(item.duration_ms);
        let end_ms = audible_end_ms.map_or(duration_ms, |end| end.min(duration_ms));
        if duration_ms == 0 || end_ms.saturating_sub(status.position_ms) > AUTOPLAY_LEAD_MS {
            // Not near the end (or seeked back): the next approach may fill again.
            self.filled_item = None;
            return false;
        }
        if !queue_at_end {
            // Tracks follow (perhaps our own batch): if they are cleared, fill again.
            self.filled_item = None;
            return false;
        }
        let wanted = enabled
            && status.state == PlaybackState::Playing
            && !status.stop_after_current
            && item.track_id.is_some()
            && self.filled_item.as_deref() != Some(item.id.as_str());
        if wanted {
            self.filled_item = Some(item.id.clone());
        }
        wanted
    }

    pub fn on_tick(
        &mut self,
        state: &AppState,
        status: &PlaybackStatusDto,
        audible_end_ms: Option<u64>,
    ) {
        let enabled = state.autoplay_enabled.load(Ordering::Relaxed);
        let at_end = state.engine.with_queue(PlaybackQueue::wants_autoplay);
        if !self.should_fill(status, audible_end_ms, enabled, at_end) {
            return;
        }
        let Some(end) = queue_end(&state.engine) else {
            return;
        };
        let engine = state.engine.clone();
        let db = state.db.clone();
        let saver = state.queue_saver.clone();
        state.rt.spawn(async move {
            let picked = pick_now(&db, &end).await;
            append(&engine, &saver, &end.current_id, picked);
        });
    }
}

/// Makes "Next" on the final track fill the queue before the engine moves.
pub fn install_next_hook(state: &AppState) {
    let db = state.db.clone();
    let saver = state.queue_saver.clone();
    let enabled = state.autoplay_enabled.clone();
    let rt = state.rt.handle().clone();
    state.engine.set_before_next_hook(Box::new(move |engine| {
        if !enabled.load(Ordering::Relaxed) || engine.stop_after_current() {
            return;
        }
        let Some(end) = queue_end(engine) else {
            return;
        };
        // A channel instead of `block_on`, which panics if the caller is already on a runtime.
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let db = db.clone();
        let current_id = end.current_id.clone();
        rt.spawn(async move {
            let _ = tx.send(pick_now(&db, &end).await);
        });
        match rx.recv_timeout(NEXT_FILL_TIMEOUT) {
            Ok(picked) => append(engine, &saver, &current_id, picked),
            Err(e) => warn!("Autoplay did not pick tracks in time: {e}"),
        }
    }));
}

/// The final track of the queue and what Autoplay needs to know about the queue.
struct QueueEnd {
    current_id: String,
    seed_ids: Vec<i64>,
    queued_ids: Vec<i64>,
}

/// `Some` while a library track is the last one that will play.
fn queue_end(engine: &AudioEngine) -> Option<QueueEnd> {
    engine.with_queue(|queue| {
        let current = queue.current_item()?;
        if current.track_id.is_none() || !queue.wants_autoplay() {
            return None;
        }
        Some(QueueEnd {
            current_id: current.id.clone(),
            seed_ids: queue.recent_track_ids(SEED_TRACKS),
            queued_ids: queue
                .items
                .iter()
                .chain([current])
                .filter_map(|i| i.track_id)
                .collect(),
        })
    })
}

async fn pick_now(db: &Database, end: &QueueEnd) -> Vec<QueueItem> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let picked = pick_autoplay_tracks(
        db,
        &end.seed_ids,
        &end.queued_ids,
        i64::try_from(now.as_secs()).unwrap_or(i64::MAX),
        now.as_nanos() as u64,
    )
    .await;
    picked.unwrap_or_else(|e| {
        warn!("Autoplay failed to pick tracks: {e}");
        Vec::new()
    })
}

fn append(engine: &AudioEngine, saver: &QueueSaver, current_id: &str, items: Vec<QueueItem>) {
    let count = items.len();
    if engine.extend_queue_if_at_end(current_id, items) {
        saver.request_save();
        info!("Autoplay added {count} tracks to the queue");
    }
}

/// Up to [`AUTOPLAY_BATCH`] library tracks outside the queue that resemble the seed tracks
/// (given in play order). Falls back to favourites, played and then random tracks.
pub async fn pick_autoplay_tracks(
    db: &Database,
    seed_ids: &[i64],
    queued_ids: &[i64],
    now_secs: i64,
    rng_seed: u64,
) -> Result<Vec<QueueItem>, StorageError> {
    let seed_records = db.get_tracks_with_album_by_ids(seed_ids).await?;
    let seed_tracks: Vec<AutoplayCandidate> = seed_ids
        .iter()
        .filter_map(|id| seed_records.get(id))
        .map(|(record, _)| candidate(record, false))
        .collect();
    let seed = AutoplaySeed::from_tracks(&seed_tracks);
    let skipped: HashSet<i64> = db
        .list_recently_skipped_ids(now_secs - RECENT_SKIP_SECS)
        .await?
        .into_iter()
        .collect();

    let mut picked: Vec<i64> = Vec::with_capacity(AUTOPLAY_BATCH);
    // Similar tracks not heard lately first, then any similar track.
    for played_before in [Some(now_secs - RECENTLY_PLAYED_SECS), None] {
        if picked.len() == AUTOPLAY_BATCH {
            break;
        }
        let exclude = [queued_ids, &picked].concat();
        let candidates: Vec<AutoplayCandidate> = db
            .list_autoplay_candidates(&seed, &exclude, played_before, CANDIDATE_LIMIT)
            .await?
            .iter()
            .map(|record| candidate(record, skipped.contains(&record.id)))
            .collect();
        let missing = AUTOPLAY_BATCH - picked.len();
        picked.extend(rank_candidates(&seed, &candidates, missing, rng_seed));
    }
    if picked.len() < AUTOPLAY_BATCH {
        let exclude = [queued_ids, &picked].concat();
        let missing = (AUTOPLAY_BATCH - picked.len()) as i64;
        let fallback = db.list_autoplay_fallback(&exclude, missing).await?;
        picked.extend(fallback.iter().map(|record| record.id));
    }

    let records = db.get_tracks_with_album_by_ids(&picked).await?;
    Ok(picked
        .iter()
        .filter_map(|id| records.get(id))
        .map(|(record, album)| QueueItem {
            id: new_queue_item_id(&format!("autoplay-{}", record.id)),
            ..record.to_queue_item(album.clone())
        })
        .collect())
}

fn candidate(record: &TrackRecord, recently_skipped: bool) -> AutoplayCandidate {
    AutoplayCandidate {
        id: record.id,
        artist: record.artist.clone(),
        album_artist: record.album_artist.clone(),
        album_id: record.album_id,
        genre: record.genre.clone(),
        bpm: record.bpm,
        key: record.initial_key.clone(),
        favorite: record.is_favorite.unwrap_or(false),
        rating: record.rating.unwrap_or(0).clamp(0, 5) as u8,
        recently_skipped,
    }
}
