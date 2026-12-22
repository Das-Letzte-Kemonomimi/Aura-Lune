//! Local music library management, the scanner and the full library refresh.

pub mod cover_finder;
mod file_check;
pub mod flac_md5;
pub mod folders;
mod mounts;
pub mod refresh;
pub mod scan_options;
mod scan_paths;
pub mod scanner;
mod tag_reader;
mod tag_refresh;
mod walk;
mod watch;
mod worker_pool;

pub use cover_finder::find_folder_cover;
pub use folders::{is_folder_available, remove_folder};
pub use mounts::SETTING_LIBRARY_MOUNT_POINTS;
pub use refresh::{
    refresh_library, refresh_library_with_cancel, RefreshMode, RefreshPhase, RefreshProgress,
    RefreshSummary,
};
pub use scan_options::{ScanOptions, ScanProgress, ScanProgressFn, WalkProgressFn};
pub use scanner::{LibraryError, LibraryScanner, ScanSummary};
pub use watch::{changes_settled, LibraryWatch, WatchBatch};
pub use worker_pool::set_worker_init_hook;
