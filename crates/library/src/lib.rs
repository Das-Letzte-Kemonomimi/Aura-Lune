//! Local music library management and the scanner.

pub mod cover_finder;
pub mod flac_md5;
pub mod scanner;
mod tag_reader;

pub use cover_finder::find_folder_cover;
pub use scanner::{LibraryError, LibraryScanner, ScanSummary};
