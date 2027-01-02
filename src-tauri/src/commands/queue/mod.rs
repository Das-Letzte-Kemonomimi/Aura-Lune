mod downloaded;
mod edit;
mod merged;
mod navigation;
mod saver;

use super::error::CommandError;
use crate::AppState;
use domain::queue::{LoopMode, PlaybackQueue, QueueCleanupAction, QueueItem, QueueMutationAck};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::State;
use tracing::{info, warn};

pub use downloaded::*;
pub(crate) use edit::edit_queue;
pub use edit::*;
pub use merged::relink_queue;
pub(crate) use merged::relink_queue_after_merges;
pub(crate) use navigation::after_track_switch;
pub use navigation::*;
pub use saver::*;

/// Unique ID for a queue item from outside the library (`<prefix>-<ms>-<counter>`).
///
/// A timestamp alone is not enough: files added in a loop (drag & drop, CLI arguments)
/// got the same ID, which broke MPRIS sync, silence trimming
/// and removing from the queue by ID.
pub fn new_queue_item_id(prefix: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let now = crate::clock::unix_millis();
    format!("{prefix}-{now}-{}", COUNTER.fetch_add(1, Ordering::Relaxed))
}

/// A queue item for a library track with its own id: the same track can sit in the queue more
/// than once, and removal, highlighting and playlist origins all go by the item id.
pub fn library_queue_item(track: &storage::TrackRecord, album_title: Option<String>) -> QueueItem {
    QueueItem {
        id: new_queue_item_id(&format!("track-{}", track.id)),
        ..track.to_queue_item(album_title)
    }
}

#[derive(serde::Serialize)]
pub struct QueueShuffleOrderDto {
    pub shuffle_order: Vec<usize>,
    pub shuffle_cursor: usize,
    pub items_revision: u64,
}

#[tauri::command]
pub async fn get_queue(state: State<'_, AppState>) -> Result<PlaybackQueue, CommandError> {
    state.run_in_order(|state| state.engine.queue()).await
}

#[tauri::command]
pub async fn get_queue_shuffle_order(
    state: State<'_, AppState>,
) -> Result<QueueShuffleOrderDto, CommandError> {
    let (shuffle_order, shuffle_cursor, items_revision) = state
        .run_in_order(|state| state.engine.queue_shuffle_order())
        .await?;
    Ok(QueueShuffleOrderDto {
        shuffle_order,
        shuffle_cursor,
        items_revision,
    })
}
