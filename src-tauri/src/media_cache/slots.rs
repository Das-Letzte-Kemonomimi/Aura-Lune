//! Limits how many image jobs run at once, and how often the cache is pruned.

use super::*;

/// How many thumbnail jobs may run at once.
pub const MAX_PARALLEL_THUMBNAILS: usize = 4;

static THUMBNAIL_SLOTS: Semaphore = Semaphore::const_new(MAX_PARALLEL_THUMBNAILS);

/// Wallpapers are resized one at a time, apart from the covers: one takes far longer than a cover,
/// and a few of them would hold up a whole cover grid.
static WALLPAPER_SLOT: Semaphore = Semaphore::const_new(1);

/// Limits how often a cache folder is measured and trimmed, since that lists every file in it.
pub struct PruneGate {
    max_writes: u32,
    interval: Duration,
    /// Files written since the last trim, and when that was.
    since_last: Mutex<(u32, Option<Instant>)>,
}

impl PruneGate {
    /// Due after `max_writes` new files or once `interval` has passed, whichever comes first.
    pub const fn new(max_writes: u32, interval: Duration) -> Self {
        Self {
            max_writes,
            interval,
            since_last: Mutex::new((0, None)),
        }
    }

    /// Counts a written file and says whether to trim the folder now.
    pub fn note_write(&self, now: Instant) -> bool {
        let mut since_last = self.since_last.lock_safe();
        let (writes, last) = &mut *since_last;
        *writes += 1;
        let due = *writes >= self.max_writes
            || last.is_none_or(|last| now.duration_since(last) >= self.interval);
        if due {
            *since_last = (0, Some(now));
        }
        due
    }
}

/// Runs wallpaper work that may resize an image, one job at a time.
pub async fn run_wallpaper_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    run_with_slot(&WALLPAPER_SLOT, job).await
}

/// Runs thumbnail work on the blocking pool, at most [`MAX_PARALLEL_THUMBNAILS`] at a time.
///
/// A cover grid asks for dozens of thumbnails at once, and each miss decodes a full-size image.
/// Unbounded, that spreads over as many threads, and the allocator keeps memory for each of them.
/// The wait happens here, before a thread is taken, so queued requests cost none.
pub async fn run_thumbnail_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    run_with_slot(&THUMBNAIL_SLOTS, job).await
}

async fn run_with_slot<T: Send + 'static>(
    slots: &'static Semaphore,
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    // The semaphores are never closed, so acquiring cannot fail.
    let slot = slots.acquire().await.ok();
    tokio::task::spawn_blocking(move || {
        // Held by the thread, so a cancelled request does not free the slot early.
        let _slot = slot;
        job()
    })
    .await
}
