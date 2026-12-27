//! Local music library management, the scanner and the full library refresh.

mod after_scan;
pub mod cover_finder;
mod file_check;
pub mod flac_md5;
pub mod folders;
mod mounts;
pub mod refresh;
mod respell;
pub mod scan_options;
mod scan_paths;
pub mod scanner;
mod source_tag;
mod tag_reader;
mod tag_refresh;
mod walk;
mod watch;
mod worker_pool;

pub use after_scan::tidy_after_scan;
pub use cover_finder::{cover_picture, find_folder_cover};
pub use folders::{is_folder_available, remove_folder};
pub use mounts::SETTING_LIBRARY_MOUNT_POINTS;
pub use refresh::{
    LibraryScan, RefreshMode, RefreshPhase, RefreshProgress, RefreshSummary, refresh_changed_paths,
    refresh_library, refresh_library_with_cancel, scan_into_library,
};
pub use scan_options::{ScanOptions, ScanProgress, ScanProgressFn, WalkProgressFn};
pub use scanner::{LibraryError, LibraryScanner, SETTING_LIBRARY_SCAN_ROOTS, ScanSummary};
pub use source_tag::{SourceTag, read_source_tag};
pub use watch::{
    ChangeReceiver, ChangeSender, LibraryWatch, WatchBatch, change_queue, changes_settled,
};
pub use worker_pool::set_worker_init_hook;
