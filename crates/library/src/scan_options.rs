//! Scan options and throttled progress reporting.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Minimum time between two progress callbacks within one pass.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

/// Files handled so far out of the files found by the walk.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ScanProgress {
    pub processed: usize,
    pub total: usize,
}

/// Progress callback. Called from async code (the database writer), never from the blocking
/// tag-reading workers.
pub type ScanProgressFn = Arc<dyn Fn(ScanProgress) + Send + Sync>;

/// Progress callback reporting the number of audio files discovered while walking directories.
pub type WalkProgressFn = Arc<dyn Fn(usize) + Send + Sync>;

/// How a scan treats unchanged files, and whom it tells. The default is an incremental scan
/// without progress reports.
#[derive(Clone, Default)]
pub struct ScanOptions {
    /// Re-read tags of files whose size and modification time did not change.
    pub force: bool,
    pub progress: Option<ScanProgressFn>,
    /// Optional cooperative cancellation flag checked during walk and tag reads.
    pub cancel: Option<Arc<AtomicBool>>,
    /// Optional callback invoked periodically while walking directories with total files found.
    pub on_walk_progress: Option<WalkProgressFn>,
}

impl ScanOptions {
    pub(crate) fn is_cancelled(&self) -> bool {
        is_set(self.cancel.as_deref())
    }
}

pub(crate) fn is_set(cancel: Option<&AtomicBool>) -> bool {
    cancel.is_some_and(|flag| flag.load(Ordering::Acquire))
}

/// Sends progress at most every [`PROGRESS_INTERVAL`], plus forced reports at pass boundaries.
pub(crate) struct ProgressThrottle {
    callback: Option<ScanProgressFn>,
    last: Option<Instant>,
    progress: ScanProgress,
}

impl ProgressThrottle {
    pub fn new(callback: Option<ScanProgressFn>, total: usize) -> Self {
        Self {
            callback,
            last: None,
            progress: ScanProgress {
                processed: 0,
                total,
            },
        }
    }

    /// Adds `n` handled files and reports if the interval has passed (or `force` is set).
    pub fn advance(&mut self, n: usize, force: bool) {
        self.progress.processed = (self.progress.processed + n).min(self.progress.total);
        let Some(callback) = &self.callback else {
            return;
        };
        if !force && self.last.is_some_and(|t| t.elapsed() < PROGRESS_INTERVAL) {
            return;
        }
        self.last = Some(Instant::now());
        callback(self.progress);
    }
}
