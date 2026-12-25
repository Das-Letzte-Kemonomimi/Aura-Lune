//! What a refresh reports while it runs and when it ends.

use super::*;

/// How much work a refresh does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshMode {
    /// Check for changes: walk the library folders, read only new and changed files, relink
    /// moved files and drop vanished ones. A backup is written only if a row is about to move
    /// or go.
    Quick,
    /// Re-read every tag, also in album folders outside the library folders, and merge duplicates.
    Full,
}

/// The step a running refresh is in, in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RefreshPhase {
    Preparing,
    Walking,
    CheckingFiles,
    ReadingTags,
    Relinking,
    MergingDuplicates,
    GroupingAlbums,
    Finishing,
}

impl RefreshPhase {
    /// The kebab-case name used in progress events.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Preparing => "preparing",
            Self::Walking => "walking",
            Self::CheckingFiles => "checking-files",
            Self::ReadingTags => "reading-tags",
            Self::Relinking => "relinking",
            Self::MergingDuplicates => "merging-duplicates",
            Self::GroupingAlbums => "grouping-albums",
            Self::Finishing => "finishing",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct RefreshProgress {
    pub phase: RefreshPhase,
    pub processed: usize,
    pub total: usize,
}

/// What a refresh changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct RefreshSummary {
    pub tracks_checked: usize,
    pub tags_reread: usize,
    /// Rows deleted because their file is gone (and no moved copy was found).
    pub missing_removed: usize,
    /// Rows whose file moved: plays and playlists now point at the new location.
    pub relinked: usize,
    /// New files that turned out to be the moved ones. They were read, but are not new songs.
    #[serde(skip)]
    pub moved_files_read: usize,
    pub duplicates_merged: usize,
    /// Same title and artist but not provably the same recording; left for the Duplicate Finder.
    pub possible_duplicates: usize,
    /// Rows kept because their drive or library folder is not there, or cannot be read.
    pub unavailable_kept: usize,
    pub albums_regrouped: usize,
    pub artists_merged: usize,
    pub errors: usize,
    pub backup_path: Option<PathBuf>,
    pub cancelled: bool,
}

impl RefreshSummary {
    /// How many tracks were added, re-read, moved, merged or removed.
    pub fn change_count(&self) -> usize {
        self.tags_reread + self.missing_removed + self.relinked + self.duplicates_merged
    }

    /// Whether any track was added, re-read, moved, merged or removed.
    pub fn has_changes(&self) -> bool {
        self.change_count() > 0
    }
}

pub(super) type Reporter = Arc<dyn Fn(RefreshProgress) + Send + Sync>;

pub(super) fn report(reporter: &Reporter, phase: RefreshPhase, processed: usize, total: usize) {
    reporter(RefreshProgress {
        phase,
        processed,
        total,
    });
}

pub(super) fn is_cancelled(cancel: Option<&Arc<AtomicBool>>) -> bool {
    cancel.is_some_and(|c| c.load(Ordering::Acquire))
}
