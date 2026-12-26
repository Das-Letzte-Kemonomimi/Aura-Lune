//! Starting with a library that is too damaged to open. The settings with the repair and the safety
//! copies are out of reach then, so the listener is asked whether to go back to a copy.

use super::pending_maintenance::open_database;
use crate::commands::error::CommandError;
use crate::commands::maintenance::jobs::{PendingJob, put_job};
use crate::commands::maintenance::safety_copies::{
    CopyReason, SafetyCopyDto, keep_file, newest_good_copy,
};
use std::path::Path;
use storage::{Database, StorageError};
use tracing::{error, info};

/// Why the library is not open.
#[derive(Debug, thiserror::Error)]
pub enum StartError {
    /// Something the listener has to be told.
    #[error("{0}")]
    Failed(String),
    /// The listener knows, and chose to leave everything as it is.
    #[error("The library is damaged, and going back to a safety copy was declined")]
    Declined,
}

impl From<StorageError> for StartError {
    fn from(e: StorageError) -> Self {
        Self::Failed(e.to_string())
    }
}

impl From<CommandError> for StartError {
    fn from(e: CommandError) -> Self {
        Self::Failed(e.to_string())
    }
}

/// Opens the library in `data_dir`. When it is too damaged for that, `ask` decides whether the
/// newest good safety copy takes its place; the damaged library is kept as another copy.
pub async fn open_or_go_back(
    data_dir: &Path,
    ask: impl FnOnce(&SafetyCopyDto) -> bool,
) -> Result<Database, StartError> {
    let e = match open_database(data_dir).await {
        Ok(db) => return Ok(db),
        Err(e) if e.is_damage() => e,
        Err(e) => return Err(e.into()),
    };
    error!("The library is damaged: {e}");
    let Some(copy) = newest_good_copy(data_dir).await? else {
        return Err(StartError::Failed(format!(
            "Your library is damaged, and there is no good safety copy to go back to. \
             The damaged file is still there. ({e})"
        )));
    };
    if !ask(&copy) {
        return Err(StartError::Declined);
    }

    info!("Going back to {}", copy.file_name);
    let file_name = copy.file_name;
    // The swap removes the current file, so nothing goes on without this copy of it.
    keep_file(
        data_dir,
        CopyReason::RestoreCopy,
        None,
        Some(file_name.clone()),
    )
    .await?;
    put_job(data_dir, &PendingJob::RestoreCopy { file_name })?;
    Ok(open_database(data_dir).await?)
}

/// The question for the listener about going back to `copy`.
pub fn question(copy: &SafetyCopyDto) -> String {
    let made = chrono::DateTime::from_timestamp(copy.created_at, 0)
        .map(|at| at.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M"))
        .map_or_else(|| copy.file_name.clone(), |at| at.to_string());
    format!(
        "Your library is damaged and cannot be opened.\n\n\
         Go back to the safety copy from {made}? What you added or changed since then will be \
         missing. The damaged library is kept as another copy.\n\n\
         Otherwise Aura-Lune closes and changes nothing."
    )
}
