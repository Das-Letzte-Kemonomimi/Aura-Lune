//! Live folder watching: file system events on the library folders become a "something changed"
//! signal, which the app answers with a quick library refresh.

use crate::folders::is_folder_available;
use crate::LibraryScanner;
use notify::event::{AccessKind, AccessMode, CreateKind, ModifyKind, RemoveKind};
use notify::{Config, Event, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};
use std::os::unix::fs::MetadataExt;
use std::path::PathBuf;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::{timeout, Instant};
use tracing::{info, warn};

/// A folder as it is mounted now. A drive unplugged and plugged back in gets another identity.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Folder {
    path: PathBuf,
    device: u64,
    inode: u64,
}

fn reachable_folders(roots: &[PathBuf]) -> Vec<Folder> {
    roots
        .iter()
        .filter(|root| root.is_absolute() && is_folder_available(root))
        .filter_map(|root| {
            let metadata = std::fs::metadata(root).ok()?;
            Some(Folder {
                path: root.clone(),
                device: metadata.dev(),
                inode: metadata.ino(),
            })
        })
        .collect()
}

/// Keeps a recursive watch on whichever library folders are there.
pub struct LibraryWatch {
    changes: mpsc::Sender<()>,
    folders: Vec<Folder>,
    watcher: Option<RecommendedWatcher>,
    updated_before: bool,
}

impl LibraryWatch {
    /// Signals on `changes` when music may have been added, changed, moved or removed. A full
    /// channel already holds a signal, so a capacity of one is enough.
    pub fn new(changes: mpsc::Sender<()>) -> Self {
        Self {
            changes,
            folders: Vec::new(),
            watcher: None,
            updated_before: false,
        }
    }

    /// Starts over if the reachable folders among `roots` differ from the last call. A folder
    /// that appears later (just added, or its drive plugged in) also counts as a change, since
    /// nobody saw what happened to it meanwhile. Blocking.
    pub fn update(&mut self, roots: &[PathBuf]) {
        let folders = reachable_folders(roots);
        let appeared = self.updated_before && folders.iter().any(|f| !self.folders.contains(f));
        self.updated_before = true;
        if folders == self.folders {
            return;
        }
        self.watcher = None;
        if !folders.is_empty() {
            match self.watch(&folders) {
                Ok(watcher) => self.watcher = Some(watcher),
                Err(e) => warn!("Cannot watch the library folders: {e}"),
            }
        }
        self.folders = folders;
        if appeared {
            let _ = self.changes.try_send(());
        }
    }

    fn watch(&self, folders: &[Folder]) -> notify::Result<RecommendedWatcher> {
        let changes = self.changes.clone();
        let handler = move |event: notify::Result<Event>| match event {
            Ok(event) if is_library_change(&event) => {
                let _ = changes.try_send(());
            }
            Ok(_) => {}
            Err(e) => warn!("Folder watcher error: {e}"),
        };
        // No "file opened" events: reading tags would trigger the next check.
        let config =
            Config::default().with_event_kinds(EventKindMask::CORE | EventKindMask::ACCESS_CLOSE);
        let mut watcher = RecommendedWatcher::new(handler, config)?;
        for folder in folders {
            // Most likely the system's inotify limit: the other folders are still watched.
            match watcher.watch(&folder.path, RecursiveMode::Recursive) {
                Ok(()) => info!("Watching {}", folder.path.display()),
                Err(e) => warn!("Cannot watch {}: {e}", folder.path.display()),
            }
        }
        Ok(watcher)
    }
}

/// Whether an event can change what the library holds.
fn is_library_change(event: &Event) -> bool {
    // The system dropped events, so anything may have happened.
    if event.need_rescan() {
        return true;
    }
    let audio = || {
        event
            .paths
            .iter()
            .any(|path| LibraryScanner::is_supported_audio_extension(path))
    };
    match event.kind {
        EventKind::Create(CreateKind::Folder) | EventKind::Remove(RemoveKind::Folder) => true,
        // A renamed folder arrives as a plain rename, and its old path is already gone.
        EventKind::Modify(ModifyKind::Name(_)) => {
            audio() || event.paths.iter().any(|path| !path.is_file())
        }
        EventKind::Create(_)
        | EventKind::Remove(_)
        | EventKind::Modify(ModifyKind::Data(_))
        | EventKind::Access(AccessKind::Close(AccessMode::Write)) => audio(),
        _ => false,
    }
}

/// Waits for a change, then until none followed for `quiet`. A steady stream of them (a large
/// copy) is cut off after `max_wait`. `false` once every sender is gone.
pub async fn changes_settled(
    changes: &mut mpsc::Receiver<()>,
    quiet: Duration,
    max_wait: Duration,
) -> bool {
    if changes.recv().await.is_none() {
        return false;
    }
    let deadline = Instant::now() + max_wait;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return true;
        }
        match timeout(quiet.min(left), changes.recv()).await {
            Ok(Some(())) => {}
            Ok(None) | Err(_) => return true,
        }
    }
}

#[cfg(test)]
#[path = "watch_test.rs"]
mod tests;
