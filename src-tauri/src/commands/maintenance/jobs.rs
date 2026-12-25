//! Work that waits for the next start, and what came of it.
//!
//! The engine, the queue and the shutdown code hold sound, settings and session in memory and
//! would write their old values back. So a job that changes those is written to a file, the app
//! restarts, and `setup::pending_maintenance` does it before anything reads the database.

use super::ResetTarget;
use crate::commands::backup::InterfacePreferences;
use crate::commands::error::CommandError;
use crate::fs_util::write_atomic;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use storage::{BackupPart, RestoreMode, RestoreSummary};
use tracing::warn;

pub(in crate::commands) const JOB_FILE: &str = "pending-maintenance.json";
const RESULT_FILE: &str = "maintenance-result.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "job", rename_all = "snake_case")]
pub enum PendingJob {
    Reset {
        target: ResetTarget,
    },
    /// `file_name` is a copy of the listener's backup in the app data directory.
    RestoreBackup {
        file_name: String,
        parts: BTreeSet<BackupPart>,
        mode: RestoreMode,
    },
    /// `file_name` is a safety copy.
    RestoreCopy {
        file_name: String,
    },
}

/// Which preferences the UI has to forget before it takes over the new ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InterfaceScope {
    Settings,
    Sound,
    Everything,
}

/// What a job did, for the UI to read once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MaintenanceResult {
    pub job: PendingJob,
    /// Why it failed. Nothing has changed then.
    pub error: Option<String>,
    /// What a restored backup brought back.
    pub summary: Option<RestoreSummary>,
    pub clear: Vec<InterfaceScope>,
    pub interface: InterfacePreferences,
}

/// Reads a file and removes it, so that a job that brings the app down is not tried again.
fn take<T: DeserializeOwned>(path: PathBuf) -> Option<T> {
    let json = std::fs::read(&path).ok()?;
    if let Err(e) = std::fs::remove_file(&path) {
        warn!("Ignoring {}, which cannot be removed: {e}", path.display());
        return None;
    }
    serde_json::from_slice(&json)
        .inspect_err(|e| warn!("Ignoring the damaged {}: {e}", path.display()))
        .ok()
}

fn put<T: Serialize>(path: &Path, value: &T) -> Result<(), CommandError> {
    let json = serde_json::to_vec(value).map_err(|e| CommandError::internal(e.to_string()))?;
    Ok(write_atomic(path, json)?)
}

pub fn put_job(data_dir: &Path, job: &PendingJob) -> Result<(), CommandError> {
    put(&data_dir.join(JOB_FILE), job)
}

pub fn take_job(data_dir: &Path) -> Option<PendingJob> {
    take(data_dir.join(JOB_FILE))
}

pub fn put_result(data_dir: &Path, result: &MaintenanceResult) -> Result<(), CommandError> {
    put(&data_dir.join(RESULT_FILE), result)
}

pub fn take_result(data_dir: &Path) -> Option<MaintenanceResult> {
    take(data_dir.join(RESULT_FILE))
}
