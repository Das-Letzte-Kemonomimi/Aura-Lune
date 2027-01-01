//! Downloads of legal audio sources.
//!
//! Safety rules:
//! - Downloads only from legal, open and direct audio sources (direct HTTPS, Creative Commons, Archive.org, legal podcasts/streams).
//! - No circumvention of DRM, paywalls or restrictions.
//! - Every destination path is normalised and protected against path traversal (../).
//! - Downloads go to a temporary file beside the target, which is moved atomically (`fs::rename`) only after successful verification.
//! - Optional on-the-fly SHA-256 checksum verification.
#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod manager;
mod paths;
mod provider;

pub use manager::{DownloadJob, DownloadJobState, DownloadManager};
pub use paths::validate_safe_destination_path;
pub use provider::{DownloadedFile, HttpDownloadProvider, ProgressCallback};

#[derive(Debug, thiserror::Error)]
pub enum DownloadError {
    #[error("HTTP network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("Disk I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("SHA-256 checksum mismatch (expected: {expected}, got: {actual})")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("Unsafe path access attempt (path traversal): {0}")]
    PathTraversal(String),
    #[error("Download was cancelled by the user")]
    Cancelled,
    #[error("Download task error: {0}")]
    General(String),
}
