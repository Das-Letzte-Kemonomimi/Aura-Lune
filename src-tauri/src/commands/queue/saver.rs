//! Saves the queue in the background, at most once per short interval.

use super::*;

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
    tx: std::sync::Arc<tokio::sync::watch::Sender<u64>>,
    items_dirty: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Set by [`Self::close`]: no save is requested or written afterwards.
    closed: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Held while the background task writes, so `close` can wait for it.
    write_gate: std::sync::Arc<tokio::sync::Mutex<()>>,
}

impl QueueSaver {
    /// How long a series of changes (e.g. dragging many items) is merged into one write.
    pub const DEBOUNCE: std::time::Duration = std::time::Duration::from_millis(300);

    pub fn spawn(
        rt: &tokio::runtime::Runtime,
        engine: std::sync::Arc<audio_engine::AudioEngine>,
        db: std::sync::Arc<storage::Database>,
    ) -> Self {
        let (tx, mut rx) = tokio::sync::watch::channel(0u64);
        let items_dirty = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let items_dirty_bg = items_dirty.clone();
        let closed = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let closed_bg = closed.clone();
        let write_gate = std::sync::Arc::new(tokio::sync::Mutex::new(()));
        let write_gate_bg = write_gate.clone();
        rt.spawn(async move {
            while rx.changed().await.is_ok() {
                let extra_wait = if engine.with_queue(|q| q.items.len() >= 1_000) {
                    std::time::Duration::from_millis(600)
                } else {
                    std::time::Duration::ZERO
                };
                tokio::time::sleep(Self::DEBOUNCE + extra_wait).await;
                rx.borrow_and_update();
                let _write = write_gate_bg.lock().await;
                if closed_bg.load(std::sync::atomic::Ordering::Acquire) {
                    return;
                }
                let save_items = items_dirty_bg.swap(false, std::sync::atomic::Ordering::AcqRel);
                if save_items {
                    let queue = engine.queue();
                    if let Err(e) = db.save_queue_state(&queue).await {
                        warn!("Failed to save the queue state: {}", e);
                    }
                    continue;
                }

                let cursor = engine.with_queue(|q| storage::QueueCursorState {
                    current_index: q.current_index,
                    loop_mode: q.loop_mode,
                    shuffle: q.shuffle,
                    shuffle_cursor: q.shuffle_cursor,
                    vacated_slot: q.vacated_slot,
                });
                match db.save_queue_cursor(&cursor).await {
                    Ok(true) => {}
                    Ok(false) => {
                        let queue = engine.queue();
                        if let Err(e) = db.save_queue_state(&queue).await {
                            warn!("Failed to save the queue state: {}", e);
                        }
                    }
                    Err(e) => warn!("Failed to save the queue cursor: {}", e),
                }
            }
        });
        Self {
            tx: std::sync::Arc::new(tx),
            items_dirty,
            closed,
            write_gate,
        }
    }

    /// Stops all further saves and waits for one that is already writing, so nothing is written
    /// after the final synchronous save on quit.
    pub async fn close(&self) {
        self.closed
            .store(true, std::sync::atomic::Ordering::Release);
        drop(self.write_gate.lock().await);
    }

    pub fn request_save(&self) {
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return;
        }
        self.items_dirty
            .store(true, std::sync::atomic::Ordering::Release);
        self.tx.send_modify(|v| *v = v.wrapping_add(1));
    }

    pub fn request_cursor_save(&self) {
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return;
        }
        self.tx.send_modify(|v| *v = v.wrapping_add(1));
    }
}
