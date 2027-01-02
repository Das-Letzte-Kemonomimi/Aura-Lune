//! Queued songs whose track became part of another one, because both were the same song.

use super::*;
use audio_engine::AudioEngine;
use storage::{Database, StorageError};

/// Points the rows of the queue to the kept tracks: a merged track is gone, and plays recorded for
/// it would be lost. Returns whether a row changed.
pub async fn relink_queue(db: &Database, engine: &AudioEngine) -> Result<bool, StorageError> {
    let uris: Vec<String> = engine.with_queue(|queue| {
        let items = queue.items.iter().chain(&queue.active_stream);
        items.map(|item| item.uri.clone()).collect()
    });
    let tracks = db.find_track_ids_by_paths_or_uris(&uris).await?;
    Ok(engine.relink_tracks(&tracks))
}

/// [`relink_queue`] after a library job that merges tracks, also one that failed halfway. Saves the
/// queue when it changed. The job counts as done without it, so an error is only logged.
pub(crate) async fn relink_queue_after_merges(state: &AppState) {
    match relink_queue(&state.db, &state.engine).await {
        Ok(true) => persist_queue_state(state),
        Ok(false) => {}
        Err(err) => warn!("Could not update the queue after merging duplicates: {err}"),
    }
}
