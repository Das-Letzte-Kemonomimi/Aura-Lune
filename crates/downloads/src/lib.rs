//! Downloads of legal audio sources.
//!
//! Safety rules:
//! - Downloads only from legal, open and direct audio sources (direct HTTP/HTTPS, Creative Commons, Archive.org, legal podcasts/streams).
//! - No circumvention of DRM, paywalls or restrictions.
//! - Every destination path is normalised and protected against path traversal (../).
//! - Downloads go to a temporary file (`.auralune_tmp_*`), which is moved atomically (`fs::rename`) only after successful verification.
//! - Optional on-the-fly SHA-256 checksum verification.

mod manager;
mod paths;
mod provider;

use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tracing::info;

pub use manager::*;
use paths::TempFileGuard;
pub use paths::*;
pub use provider::*;

#[derive(Debug, Error)]
pub enum DownloadError {
    #[error("HTTP network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("Disk I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("SHA-256 checksum mismatch (expected: {expected}, got: {actual})")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("Unsafe path access attempt (path traversal): {0}")]
    PathTraversal(String),
    #[error("No supported provider for the given URL: {0}")]
    UnsupportedUrl(String),
    #[error("Download was cancelled by the user")]
    Cancelled,
    #[error("Download task error: {0}")]
    General(String),
}

/// Download job state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum DownloadJobState {
    Pending,
    Downloading,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl DownloadJobState {
    fn is_finished(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Cancelled)
    }
}

/// Metadata of a queued download job.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DownloadJob {
    pub id: String,
    pub provider: String,
    pub remote_url: String,
    pub destination_path: String,
    pub state: DownloadJobState,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub expected_sha256: Option<String>,
    pub actual_sha256: Option<String>,
    pub error: Option<String>,
    pub created_at: u64,
    pub completed_at: Option<u64>,
}

/// Monotonic process counter: unique job IDs and temp file names.
fn next_sequence() -> u64 {
    static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    SEQUENCE.fetch_add(1, Ordering::Relaxed)
}
