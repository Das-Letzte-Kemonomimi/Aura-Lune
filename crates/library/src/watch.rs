//! Live folder watching: file system events on the library folders become a "something changed"
//! signal, which the app answers with a quick library refresh.

use crate::LibraryScanner;
use crate::folders::is_folder_available;
#[cfg(target_os = "linux")]
use crate::mounts::mount_points;
use notify::event::{AccessKind, AccessMode, CreateKind, ModifyKind, RemoveKind};
use notify::{Config, Event, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::sync::mpsc::error::TrySendError;
use tokio::time::{Instant, timeout};
use tracing::{info, warn};

/// Updates between tries at a folder that could not be watched.
const RETRY_EVERY: u32 = 6;
/// Maximum number of individual file paths coalesced before falling back to a full rescan.
const MAX_WATCH_PATHS: usize = 500;

/// Coalesced file system change emitted by [`LibraryWatch`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchBatch {
    /// Specific audio files that were created, modified, renamed, or deleted.
    Paths(Vec<PathBuf>),
    /// A folder change or watcher overflow that warrants checking the whole library.
    FullRescan,
}

/// A queue for changes. Those that find it full are not lost: the next batch then asks for a check
/// of the whole library.
pub fn change_queue(capacity: usize) -> (ChangeSender, ChangeReceiver) {
    let (tx, rx) = mpsc::channel(capacity);
    let overflowed = Arc::new(AtomicBool::new(false));
    (
        ChangeSender {
            tx,
            overflowed: Arc::clone(&overflowed),
        },
        ChangeReceiver { rx, overflowed },
    )
}

#[derive(Clone)]
pub struct ChangeSender {
    tx: mpsc::Sender<WatchBatch>,
    overflowed: Arc<AtomicBool>,
}

impl ChangeSender {
    fn send(&self, batch: WatchBatch) {
        if let Err(TrySendError::Full(_)) = self.tx.try_send(batch) {
            self.overflowed.store(true, Ordering::Release);
        }
    }
}

pub struct ChangeReceiver {
    rx: mpsc::Receiver<WatchBatch>,
    overflowed: Arc<AtomicBool>,
}

/// A folder as it is mounted now. A drive unplugged and plugged back in gets another identity.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Folder {
    path: PathBuf,
    device: u64,
    inode: u64,
    /// Drives mounted inside it: a watch does not reach one mounted after it started.
    mounts: Vec<PathBuf>,
}

fn folder_identity(metadata: &std::fs::Metadata) -> (u64, u64) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        (metadata.dev(), metadata.ino())
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        (0, 0)
    }
}

fn reachable_folders(roots: &[PathBuf], mounted: &[PathBuf]) -> Vec<Folder> {
    roots
        .iter()
        .filter(|root| root.is_absolute() && is_folder_available(root))
        .filter_map(|root| {
            let metadata = std::fs::metadata(root).ok()?;
            let (device, inode) = folder_identity(&metadata);
            let mut mounts: Vec<PathBuf> = mounted
                .iter()
                .filter(|mount| *mount != root && mount.starts_with(root))
                .cloned()
                .collect();
            mounts.sort();
            Some(Folder {
                path: root.clone(),
                device,
                inode,
                mounts,
            })
        })
        .collect()
}

/// Keeps a recursive watch on whichever library folders are there.
pub struct LibraryWatch {
    changes: ChangeSender,
    folders: Vec<Folder>,
    watcher: Option<RecommendedWatcher>,
    updated_before: bool,
    /// Folders that could not be watched, usually because of the system's limit on watches.
    unwatched: Vec<PathBuf>,
    updates_since_try: u32,
}

impl LibraryWatch {
    /// Signals on `changes` when music may have been added, changed, moved or removed.
    pub fn new(changes: ChangeSender) -> Self {
        Self {
            changes,
            folders: Vec::new(),
            watcher: None,
            updated_before: false,
            unwatched: Vec::new(),
            updates_since_try: 0,
        }
    }

    /// Starts over if the reachable folders among `roots`, or the drives mounted inside them,
    /// differ from the last call. A folder that appears later (just added, or its drive plugged
    /// in) also counts as a change, since nobody saw what happened to it meanwhile. Blocking.
    pub fn update(&mut self, roots: &[PathBuf]) {
        #[cfg(target_os = "linux")]
        let mounted = {
            let table = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
            mount_points(&table, 4)
        };
        #[cfg(not(target_os = "linux"))]
        let mounted: Vec<PathBuf> = Vec::new();
        self.update_with(roots, &mounted);
    }

    fn update_with(&mut self, roots: &[PathBuf], mounted: &[PathBuf]) {
        let folders = reachable_folders(roots, mounted);
        let appeared = self.updated_before && folders.iter().any(|f| !self.folders.contains(f));
        self.updated_before = true;
        if folders == self.folders {
            self.retry_unwatched();
            return;
        }
        self.watcher = None;
        self.unwatched = folders.iter().map(|f| f.path.clone()).collect();
        self.updates_since_try = 0;
        self.folders = folders;
        self.watch_unwatched();
        if appeared {
            self.changes.send(WatchBatch::FullRescan);
        }
    }

    fn retry_unwatched(&mut self) {
        if self.unwatched.is_empty() {
            return;
        }
        self.updates_since_try += 1;
        if self.updates_since_try < RETRY_EVERY {
            return;
        }
        self.updates_since_try = 0;
        // Nobody saw what happened in a folder while it was not watched.
        if self.watch_unwatched() {
            self.changes.send(WatchBatch::FullRescan);
        }
    }

    /// Tries to watch every folder that is not watched yet. Whether any was added.
    fn watch_unwatched(&mut self) -> bool {
        if self.unwatched.is_empty() {
            return false;
        }
        if self.watcher.is_none() {
            match self.new_watcher() {
                Ok(watcher) => self.watcher = Some(watcher),
                Err(e) => warn!("Cannot watch the library folders: {e}"),
            }
        }
        let Some(watcher) = self.watcher.as_mut() else {
            return false;
        };
        let before = self.unwatched.len();
        // Most likely the system's inotify limit: the other folders are still watched.
        self.unwatched
            .retain(|path| match watcher.watch(path, RecursiveMode::Recursive) {
                Ok(()) => {
                    info!("Watching {}", path.display());
                    false
                }
                Err(e) => {
                    warn!("Cannot watch {}: {e}", path.display());
                    true
                }
            });
        self.unwatched.len() < before
    }

    fn new_watcher(&self) -> notify::Result<RecommendedWatcher> {
        let changes = self.changes.clone();
        let handler = move |event: notify::Result<Event>| match event {
            Ok(event) => {
                if let Some(batch) = classify_event(&event) {
                    changes.send(batch);
                }
            }
            Err(e) => warn!("Folder watcher error: {e}"),
        };
        // No "file opened" events: reading tags would trigger the next check.
        let config =
            Config::default().with_event_kinds(EventKindMask::CORE | EventKindMask::ACCESS_CLOSE);
        RecommendedWatcher::new(handler, config)
    }
}

/// Classifies an OS filesystem event as a targeted path batch, a full rescan, or noise.
fn classify_event(event: &Event) -> Option<WatchBatch> {
    // The system dropped events, so anything may have happened.
    if event.need_rescan() {
        return Some(WatchBatch::FullRescan);
    }
    // What a running download does in its staging folder is not a change of the library, nor is the
    // copy that a tag edit writes before it takes the place of the song.
    let paths: Vec<&PathBuf> = event
        .paths
        .iter()
        .filter(|path| {
            !domain::paths::is_in_download_staging(path)
                && !domain::paths::is_tag_staging_file(path)
        })
        .collect();
    if paths.is_empty() && !event.paths.is_empty() {
        return None;
    }
    let audio_paths = || -> Vec<PathBuf> {
        paths
            .iter()
            .copied()
            .filter(|path| LibraryScanner::is_supported_audio_extension(path))
            .cloned()
            .collect()
    };
    match event.kind {
        EventKind::Create(CreateKind::Folder) | EventKind::Remove(RemoveKind::Folder) => {
            Some(WatchBatch::FullRescan)
        }
        // A renamed folder arrives as a plain rename, and its old path is already gone.
        EventKind::Modify(ModifyKind::Name(_)) => {
            let audio = audio_paths();
            if audio.len() == paths.len() && !audio.is_empty() {
                Some(WatchBatch::Paths(audio))
            } else if paths.iter().any(|path| !path.is_file()) {
                Some(WatchBatch::FullRescan)
            } else if !audio.is_empty() {
                Some(WatchBatch::Paths(audio))
            } else {
                None
            }
        }
        EventKind::Create(_)
        | EventKind::Remove(_)
        | EventKind::Modify(ModifyKind::Data(_))
        | EventKind::Access(AccessKind::Close(AccessMode::Write)) => {
            let paths = audio_paths();
            (!paths.is_empty()).then_some(WatchBatch::Paths(paths))
        }
        _ => None,
    }
}

#[cfg(test)]
fn is_library_change(event: &Event) -> bool {
    classify_event(event).is_some()
}

/// Waits for a change, then coalesces events until none follow for `quiet`. A steady stream of
/// them (a large copy) is cut off after `max_wait`. Returns `None` once every sender is gone.
pub async fn changes_settled(
    changes: &mut ChangeReceiver,
    quiet: Duration,
    max_wait: Duration,
) -> Option<WatchBatch> {
    let first = changes.rx.recv().await?;
    let mut full_rescan = matches!(first, WatchBatch::FullRescan);
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut ordered: Vec<PathBuf> = Vec::new();
    if let WatchBatch::Paths(paths) = first {
        for p in paths {
            if seen.insert(p.clone()) {
                ordered.push(p);
            }
        }
        if ordered.len() > MAX_WATCH_PATHS {
            full_rescan = true;
        }
    }

    let deadline = Instant::now() + max_wait;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        match timeout(quiet.min(left), changes.rx.recv()).await {
            Ok(Some(WatchBatch::FullRescan)) => {
                full_rescan = true;
            }
            Ok(Some(WatchBatch::Paths(paths))) => {
                if !full_rescan {
                    for p in paths {
                        if seen.insert(p.clone()) {
                            ordered.push(p);
                        }
                    }
                    if ordered.len() > MAX_WATCH_PATHS {
                        full_rescan = true;
                    }
                }
            }
            Ok(None) | Err(_) => break,
        }
    }

    let overflowed = changes.overflowed.swap(false, Ordering::AcqRel);
    if full_rescan || overflowed || ordered.is_empty() {
        Some(WatchBatch::FullRescan)
    } else {
        Some(WatchBatch::Paths(ordered))
    }
}

#[cfg(test)]
#[path = "watch_test.rs"]
mod tests;
