//! A scan the user asked for: reads the given files and folders, then checks what became of the
//! songs whose files are gone.

use super::*;
use crate::scanner::ScanSummary;

/// What a scan did: to the scanned paths, and to the whole library in the check after it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LibraryScan {
    pub scan: ScanSummary,
    pub refresh: RefreshSummary,
}

impl LibraryScan {
    /// Songs that are new or were read again. The new file of a moved song is not a new song.
    pub fn new_or_updated(&self) -> usize {
        (self.scan.new_or_updated_tracks + self.refresh.tags_reread)
            .saturating_sub(self.refresh.moved_files_read)
    }

    /// Songs that were renamed or moved and kept their plays, rating and playlists.
    pub fn relinked(&self) -> usize {
        self.scan.respelled + self.refresh.relinked
    }

    /// Whether the scan or the check after it was stopped.
    pub fn cancelled(&self) -> bool {
        self.scan.cancelled || self.refresh.cancelled
    }

    /// How many tracks were added, re-read, moved or removed.
    pub fn change_count(&self) -> usize {
        self.new_or_updated() + self.relinked() + self.refresh.missing_removed
    }
}

/// Reads `paths` into the library. If a folder is among them, a [`RefreshMode::Quick`] refresh of
/// `roots` follows, so a renamed or moved song keeps its plays, rating and playlists, a track on
/// an absent drive stays, and `backup_path` receives a database copy before a row moves or goes.
/// `roots` are the library folders, the ones in `paths` included.
///
/// Once the scan has changed something, a failing refresh only counts as an error in its summary.
pub async fn scan_into_library(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    paths: &[PathBuf],
    options: ScanOptions,
    backup_path: Option<PathBuf>,
    progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
) -> Result<LibraryScan, LibraryError> {
    // The scan itself sees only `paths`: a file missing there may have moved to another folder.
    let options = ScanOptions {
        remove_stale: false,
        ..options
    };
    let known_before: HashSet<i64> = db
        .track_scan_index()
        .await?
        .into_values()
        .map(|entry| entry.id)
        .collect();
    let mut result = LibraryScan {
        scan: scanner.scan_paths_with_options(paths, db, &options).await?,
        ..LibraryScan::default()
    };
    let given = paths.to_vec();
    let has_folder =
        tokio::task::spawn_blocking(move || given.iter().any(|path| path.is_dir())).await?;
    if result.scan.cancelled || !has_folder {
        return Ok(result);
    }

    let refreshed = refresh_quick(
        scanner,
        db,
        &absolute(roots),
        backup_path.as_deref(),
        options.cancel,
        &(Arc::new(progress) as Reporter),
        Some(&known_before),
    )
    .await;
    match refreshed {
        Ok(refresh) => result.refresh = refresh,
        Err(err) if result.scan.new_or_updated_tracks > 0 => {
            warn!("Checking for moved and deleted songs after a scan failed: {err}");
            result.scan.errors += 1;
        }
        Err(err) => return Err(err),
    }
    Ok(result)
}
