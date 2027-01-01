//! Saves the queue in the background, at most once per short interval.

use super::*;
use audio_engine::AudioEngine;
use std::sync::Arc;
use std::time::Duration;
use storage::{Database, QueueCursorState};
use tokio::sync::{Mutex, watch};

/// Schedules a full queue save (items + cursor) — used when queue contents change.
pub fn persist_queue_state(state: &AppState) {
    state.queue_saver.request_save();
}

/// Schedules a cursor-only queue save (`current_index`, `loop_mode`, `shuffle`, `shuffle_cursor`).
pub fn persist_queue_cursor(state: &AppState) {
    state.queue_saver.request_cursor_save();
}

/// A single delayed write of the playback queue to the database.
#[derive(Clone)]
pub struct QueueSaver {
    tx: Arc<watch::Sender<()>>,
    items_dirty: Arc<AtomicBool>,
    /// Set by [`Self::close`]: no save is requested or written afterwards.
    closed: Arc<AtomicBool>,
    /// Held while the background task writes, so `close` can wait for it.
    write_gate: Arc<Mutex<()>>,
}

impl QueueSaver {
    /// How long a series of changes (e.g. dragging many items) is merged into one write.
    pub const DEBOUNCE: Duration = Duration::from_millis(300);

    pub fn spawn(
        rt: &tokio::runtime::Runtime,
        engine: Arc<AudioEngine>,
        db: Arc<Database>,
    ) -> Self {
        let (tx, mut rx) = watch::channel(());
        let items_dirty = Arc::new(AtomicBool::new(false));
        let closed = Arc::new(AtomicBool::new(false));
        let write_gate = Arc::new(Mutex::new(()));
        let saver = Self {
            tx: Arc::new(tx),
            items_dirty: items_dirty.clone(),
            closed: closed.clone(),
            write_gate: write_gate.clone(),
        };
        rt.spawn(async move {
            while rx.changed().await.is_ok() {
                let is_long = engine.with_queue(|q| q.items.len() >= 1_000);
                let extra_wait = Duration::from_millis(if is_long { 600 } else { 0 });
                tokio::time::sleep(Self::DEBOUNCE + extra_wait).await;
                rx.borrow_and_update();
                let _write = write_gate.lock().await;
                if closed.load(Ordering::Acquire) {
                    return;
                }
                let save_items = items_dirty.swap(false, Ordering::AcqRel);
                if let Err(e) = save_queue(&engine, &db, save_items).await {
                    warn!("Failed to save the queue: {e}");
                    if save_items {
                        // The next save, even of the place alone, writes the items again.
                        items_dirty.store(true, Ordering::Release);
                    }
                }
            }
        });
        saver
    }

    /// Stops all further saves and waits for one that is already writing, so nothing is written
    /// after the final synchronous save on quit.
    pub async fn close(&self) {
        self.closed.store(true, Ordering::Release);
        drop(self.write_gate.lock().await);
    }

    pub fn request_save(&self) {
        self.items_dirty.store(true, Ordering::Release);
        self.request_cursor_save();
    }

    pub fn request_cursor_save(&self) {
        if !self.closed.load(Ordering::Acquire) {
            self.tx.send_replace(());
        }
    }
}

/// Saves the place in the queue, and its items when `with_items` or when none are saved yet.
async fn save_queue(
    engine: &AudioEngine,
    db: &Database,
    with_items: bool,
) -> Result<(), storage::StorageError> {
    if !with_items {
        let cursor = engine.with_queue(|q| QueueCursorState {
            current_index: q.current_index,
            loop_mode: q.loop_mode,
            shuffle: q.shuffle,
            shuffle_cursor: q.shuffle_cursor,
            vacated_slot: q.vacated_slot,
        });
        if db.save_queue_cursor(&cursor).await? {
            return Ok(());
        }
    }
    db.save_queue_state(&engine.queue()).await
}
