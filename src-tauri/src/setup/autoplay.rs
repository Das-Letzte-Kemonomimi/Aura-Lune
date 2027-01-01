//! Autoplay: when the queue runs out, similar library tracks are appended to it.
//!
//! It runs in the backend, so it also works while the window is hidden in the tray:
//! - [`super::playback_ticker`] calls [`AutoplayFiller::on_tick`], which fills the queue in the
//!   background during the last [`AUTOPLAY_LEAD_MS`] of the final track; the engine's normal EOS
//!   path (crossfade, play events) then moves on,
//! - the engine's before-next hook ([`install_next_hook`]) fills it first when "Next" is asked on
//!   the final track, whatever asked: UI, tray, MPRIS or the control socket.

use crate::AppState;
use crate::commands::playback::PlaybackStatusDto;
use crate::commands::queue::{QueueSaver, new_queue_item_id};
use audio_engine::AudioEngine;
use audio_engine::sound_models::SOUND_MODEL_ID;
use audio_engine::sync::RwLockExt;
use domain::PlaybackState;
use domain::autoplay::{AutoplayCandidate, AutoplaySeed, rank_candidates};
use domain::queue::{PlaybackQueue, QueueItem};
use domain::similarity::average;
use domain::sound_matrix::{SoundMatrix, most_similar};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use storage::{Database, StorageError, TrackArtist, TrackRecord};
use tracing::{info, warn};

/// How long before the end of the final track the queue is filled.
pub const AUTOPLAY_LEAD_MS: u64 = 20_000;
/// Tracks appended at a time.
pub const AUTOPLAY_BATCH: usize = 5;
/// Tracks at the end of the queue that describe what is being listened to.
const SEED_TRACKS: usize = 5;
/// Similar tracks loaded for ranking.
const CANDIDATE_LIMIT: i64 = 300;
/// Tracks that sound alike, ranked along with them whatever their tags say.
const SOUND_CANDIDATES: usize = 100;
/// Tracks a song radio queues after the song itself.
pub const RADIO_LENGTH: usize = 24;
/// Tracks played within this window are only picked when nothing else matches.
const RECENTLY_PLAYED_SECS: i64 = 3 * 60 * 60;
/// Skips within this window push a track down the ranking.
const RECENT_SKIP_SECS: i64 = 7 * 24 * 60 * 60;
/// How long a fill that failed waits before the ticker may try again.
const FILL_RETRY_DELAY: Duration = Duration::from_secs(2);
/// The longest "Next" waits for the picks before moving without them.
const NEXT_FILL_TIMEOUT: Duration = Duration::from_secs(3);

/// Decides when the ticker fills the queue, once per approach to the end of a track.
#[derive(Debug, Default)]
pub struct AutoplayFiller {
    filled_item: Option<String>,
    /// Set when the fill for `filled_item` failed: it did not happen, so it may be tried again.
    retry: Arc<AtomicBool>,
}

impl AutoplayFiller {
    /// Whether to fill now. `audible_end_ms` is where trailing silence is skipped, if it is.
    /// `queue_at_end` locks the queue, so it is asked only when everything else allows a fill.
    pub fn should_fill(
        &mut self,
        status: &PlaybackStatusDto,
        audible_end_ms: Option<u64>,
        enabled: bool,
        queue_at_end: impl FnOnce() -> bool,
    ) -> bool {
        if self.retry.swap(false, Ordering::AcqRel) {
            self.filled_item = None;
        }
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
        if !enabled || status.state != PlaybackState::Playing {
            return false;
        }
        if !queue_at_end() {
            // Tracks follow (perhaps our own batch): if they are cleared, fill again.
            self.filled_item = None;
            return false;
        }
        let wanted = !status.stop_after_current
            && item.track_id.is_some()
            && self.filled_item.as_deref() != Some(item.id.as_str());
        if wanted {
            self.filled_item = Some(item.id.clone());
        }
        wanted
    }

    /// The call that says that the fill [`Self::should_fill`] asked for last did not happen.
    pub fn on_failure(&self) -> impl FnOnce() + Send + 'static {
        let retry = Arc::clone(&self.retry);
        move || retry.store(true, Ordering::Release)
    }

    pub fn on_tick(
        &mut self,
        state: &AppState,
        status: &PlaybackStatusDto,
        audible_end_ms: Option<u64>,
    ) {
        let enabled = state.settings.autoplay.load(Ordering::Relaxed);
        let at_end = || state.engine.with_queue(PlaybackQueue::wants_autoplay);
        if !self.should_fill(status, audible_end_ms, enabled, at_end) {
            return;
        }
        let Some(end) = queue_end(&state.engine) else {
            return;
        };
        let engine = state.engine.clone();
        let db = state.db.clone();
        let saver = state.queue_saver.clone();
        let try_again = self.on_failure();
        state.rt.spawn(async move {
            match try_pick_now(&db, &end).await {
                Ok(picked) => append(&engine, &saver, &end.current_id, picked),
                Err(e) => {
                    warn!("Autoplay failed to pick tracks, trying again: {e}");
                    tokio::time::sleep(FILL_RETRY_DELAY).await;
                    try_again();
                }
            }
        });
    }
}

/// Makes "Next" on the final track fill the queue before the engine moves.
pub fn install_next_hook(state: &AppState) {
    let db = state.db.clone();
    let saver = state.queue_saver.clone();
    let enabled = state.settings.autoplay.clone();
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

async fn try_pick_now(db: &Database, end: &QueueEnd) -> Result<Vec<QueueItem>, StorageError> {
    let now = crate::clock::since_epoch();
    pick_autoplay_tracks(
        db,
        &end.seed_ids,
        &end.queued_ids,
        i64::try_from(now.as_secs()).unwrap_or(i64::MAX),
        now.as_nanos() as u64,
    )
    .await
}

async fn pick_now(db: &Database, end: &QueueEnd) -> Vec<QueueItem> {
    let picked = try_pick_now(db, end).await;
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
    let picked =
        pick_similar_tracks(db, seed_ids, queued_ids, AUTOPLAY_BATCH, now_secs, rng_seed).await?;
    queue_items(db, &picked.ids, "autoplay").await
}

/// A queue that starts with one song and goes on with up to [`RADIO_LENGTH`] like it.
#[derive(Debug, Clone)]
pub struct SongRadio {
    pub items: Vec<QueueItem>,
    /// Whether the sound of the song was compared, not only its tags.
    pub by_sound: bool,
}

/// `None` when the track is not in the library.
pub async fn song_radio(
    db: &Database,
    track_id: i64,
    now_secs: i64,
    rng_seed: u64,
) -> Result<Option<SongRadio>, StorageError> {
    let mut items = queue_items(db, &[track_id], "song-radio").await?;
    if items.is_empty() {
        return Ok(None);
    }
    let picked = pick_similar_tracks(
        db,
        &[track_id],
        &[track_id],
        RADIO_LENGTH,
        now_secs,
        rng_seed,
    )
    .await?;
    items.extend(queue_items(db, &picked.ids, "song-radio").await?);
    Ok(Some(SongRadio {
        items,
        by_sound: picked.by_sound,
    }))
}

/// The library tracks with these ids, in order, as new queue items.
pub(crate) async fn queue_items(
    db: &Database,
    ids: &[i64],
    prefix: &str,
) -> Result<Vec<QueueItem>, StorageError> {
    let records = db.get_tracks_with_album_by_ids(ids).await?;
    Ok(ids
        .iter()
        .filter_map(|id| records.get(id))
        .map(|(record, album)| QueueItem {
            id: new_queue_item_id(&format!("{prefix}-{}", record.id)),
            ..record.to_queue_item(album.clone())
        })
        .collect())
}

struct Picked {
    ids: Vec<i64>,
    by_sound: bool,
}

/// The analysed library next to the average sound of the seed tracks.
struct Likeness {
    sounds: Arc<RwLock<SoundMatrix>>,
    target: Arc<[f32]>,
}

impl Likeness {
    /// How alike the `tag_matches` sound, followed by the [`SOUND_CANDIDATES`] most similar
    /// tracks outside them and `exclude`.
    async fn compare(
        &self,
        tag_matches: HashSet<i64>,
        exclude: &[i64],
    ) -> Result<(HashMap<i64, f32>, Vec<(i64, f32)>), StorageError> {
        let (sounds, target) = (self.sounds.clone(), self.target.clone());
        let taken: HashSet<i64> = exclude.iter().chain(&tag_matches).copied().collect();
        tokio::task::spawn_blocking(move || {
            let sounds = sounds.read_safe();
            let of_matches = sounds
                .similarities(&target, |id| tag_matches.contains(&id))
                .collect();
            let others = sounds.similarities(&target, |id| !taken.contains(&id));
            (of_matches, most_similar(others, SOUND_CANDIDATES))
        })
        .await
        .map_err(|e| StorageError::Task(e.to_string()))
    }
}

/// `None` when none of the seed tracks has been analysed.
async fn sound_likeness(db: &Database, seed_ids: &[i64]) -> Result<Option<Likeness>, StorageError> {
    let seed = db.embeddings_of(SOUND_MODEL_ID, seed_ids).await?;
    let Some(target) = average(seed.iter().map(|(_, e)| e.as_slice())) else {
        return Ok(None);
    };
    Ok(Some(Likeness {
        sounds: db.sound_matrix(SOUND_MODEL_ID).await?,
        target: target.into(),
    }))
}

async fn pick_similar_tracks(
    db: &Database,
    seed_ids: &[i64],
    queued_ids: &[i64],
    batch: usize,
    now_secs: i64,
    rng_seed: u64,
) -> Result<Picked, StorageError> {
    let seed_records = db.get_tracks_with_album_by_ids(seed_ids).await?;
    let seed_credits = db.list_track_artists(seed_ids).await?;
    let seed_tracks: Vec<AutoplayCandidate> = seed_ids
        .iter()
        .filter_map(|id| seed_records.get(id))
        .map(|(record, _)| candidate(record, &seed_credits, false))
        .collect();
    let seed = AutoplaySeed::from_tracks(&seed_tracks);
    let skipped: HashSet<i64> = db
        .list_recently_skipped_ids(now_secs - RECENT_SKIP_SECS)
        .await?
        .into_iter()
        .collect();
    let likeness = sound_likeness(db, seed_ids).await?;

    let mut picked: Vec<i64> = Vec::with_capacity(batch);
    // Similar tracks not heard lately first, then any similar track.
    for played_before in [Some(now_secs - RECENTLY_PLAYED_SECS), None] {
        if picked.len() == batch {
            break;
        }
        let exclude = [queued_ids, &picked].concat();
        let mut records = db
            .list_autoplay_candidates(&seed, &exclude, played_before, CANDIDATE_LIMIT)
            .await?;
        let mut similarity: HashMap<i64, f32> = HashMap::new();
        let mut alike: Vec<i64> = Vec::new();
        if let Some(likeness) = &likeness {
            let tag_matches = records.iter().map(|record| record.id).collect();
            let (of_matches, others) = likeness.compare(tag_matches, &exclude).await?;
            similarity = of_matches;
            alike = others.iter().map(|(id, _)| *id).collect();
            similarity.extend(others);
        }
        let mut alike_records = db.get_tracks_with_album_by_ids(&alike).await?;
        records.extend(
            alike
                .iter()
                .filter_map(|id| alike_records.remove(id))
                .map(|(record, _)| record)
                .filter(|record| {
                    played_before
                        .is_none_or(|before| record.last_played_at.is_none_or(|at| at < before))
                }),
        );
        let record_ids: Vec<i64> = records.iter().map(|record| record.id).collect();
        let credits = db.list_track_artists(&record_ids).await?;
        let candidates: Vec<AutoplayCandidate> = records
            .iter()
            .map(|record| AutoplayCandidate {
                similarity: similarity.get(&record.id).copied(),
                ..candidate(record, &credits, skipped.contains(&record.id))
            })
            .collect();
        let missing = batch - picked.len();
        picked.extend(rank_candidates(&seed, &candidates, missing, rng_seed));
    }
    if picked.len() < batch {
        let exclude = [queued_ids, &picked].concat();
        let missing = (batch - picked.len()) as i64;
        let fallback = db.list_autoplay_fallback(&exclude, missing).await?;
        picked.extend(fallback.iter().map(|record| record.id));
    }

    Ok(Picked {
        ids: picked,
        by_sound: likeness.is_some(),
    })
}

fn candidate(
    record: &TrackRecord,
    credits: &HashMap<i64, Vec<TrackArtist>>,
    recently_skipped: bool,
) -> AutoplayCandidate {
    let mut artists: Vec<String> = credits
        .get(&record.id)
        .into_iter()
        .flatten()
        .filter(|artist| artist.role == "primary")
        .map(|artist| artist.name.clone())
        .collect();
    if artists.is_empty() {
        artists.push(record.artist.clone());
    }
    AutoplayCandidate {
        id: record.id,
        artists,
        album_artist: record.album_artist.clone(),
        album_id: record.album_id,
        genre: record.genre.clone(),
        bpm: record.bpm,
        key: record.initial_key.clone(),
        favorite: record.is_favorite.unwrap_or(false),
        rating: record.rating.unwrap_or(0).clamp(0, 5) as u8,
        recently_skipped,
        similarity: None,
    }
}
