//! The errors, summary and shared state of a scan.

use super::*;

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("Database error: {0}")]
    Storage(#[from] storage::StorageError),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("lofty file read error: {0}")]
    Lofty(#[from] lofty::error::FileParseError),
    #[error("Interrupted file read task: {0}")]
    Task(#[from] tokio::task::JoinError),
}

/// Summary of a scan run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ScanSummary {
    pub total_files_found: usize,
    pub new_or_updated_tracks: usize,
    pub skipped_unchanged: usize,
    /// Tracks and merged copies whose files were renamed in upper or lower case only (Windows).
    pub respelled: usize,
    pub errors: usize,
    /// Number of records removed from the database because their files disappeared from disk.
    pub removed_stale: usize,
    /// `true` when the scan stopped early due to cooperative cancellation.
    pub cancelled: bool,
}

impl ScanSummary {
    pub(crate) fn add(&mut self, other: &ScanSummary) {
        self.total_files_found += other.total_files_found;
        self.new_or_updated_tracks += other.new_or_updated_tracks;
        self.skipped_unchanged += other.skipped_unchanged;
        self.respelled += other.respelled;
        self.errors += other.errors;
        self.removed_stale += other.removed_stale;
        self.cancelled |= other.cancelled;
    }
}

pub(crate) struct ScanState {
    pub(crate) known: HashMap<String, TrackScanEntry>,
    /// Paths of merged duplicate copies (`track_path_aliases`) and the track each resolves to.
    pub(crate) aliases: HashMap<String, i64>,
    pub(crate) missing_covers: HashMap<String, i64>,
    pub(crate) recovered_albums: HashSet<i64>,
    pub(crate) checked_cover_dirs: HashSet<(i64, PathBuf)>,
    pub(crate) context: Arc<ScanContext>,
}

impl ScanState {
    /// Follows paths that [`adopt_new_spellings`] changed in the database.
    pub(crate) fn respell(&mut self, respelled: Vec<Respelling>) {
        for Respelling { old, new } in respelled {
            if let Some(entry) = self.known.remove(&old) {
                self.known.insert(new.clone(), entry);
            }
            if let Some(album_id) = self.missing_covers.remove(&old) {
                self.missing_covers.insert(new.clone(), album_id);
            }
            if let Some(track_id) = self.aliases.remove(&old) {
                self.aliases.insert(new, track_id);
            }
        }
    }
}
