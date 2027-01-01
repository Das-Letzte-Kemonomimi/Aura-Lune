//! Does the maintenance that was left for this start (see `commands::maintenance::jobs`), before
//! anything reads the database.

use super::app_init::DATABASE_FILE;
use super::database_swap::{finish_interrupted_swap, old_database_waits, replace_database};
use crate::commands::backup::{InterfacePreferences, restore_backup_file};
use crate::commands::error::CommandError;
use crate::commands::integrations::search::secrets::forget_sign_in_files;
use crate::commands::maintenance::ResetTarget;
use crate::commands::maintenance::jobs::{
    InterfaceScope, MaintenanceResult, PendingJob, put_result, take_job,
};
use crate::commands::maintenance::safety_copies::{
    find_copy, interface_of, make_copy_before_update,
};
use domain::DomainError;
use std::collections::BTreeSet;
use std::path::Path;
use storage::{BackupPart, Database, RestoreMode, RestoreSummary, StorageError};
use tracing::{info, warn};

/// What a job that worked leaves for the UI.
#[derive(Default)]
struct Done {
    summary: Option<RestoreSummary>,
    clear: Vec<InterfaceScope>,
    interface: InterfacePreferences,
}

fn scopes(parts: &BTreeSet<BackupPart>) -> Vec<InterfaceScope> {
    parts
        .iter()
        .filter_map(|part| match part {
            BackupPart::Settings => Some(InterfaceScope::Settings),
            BackupPart::Sound => Some(InterfaceScope::Sound),
            _ => None,
        })
        .collect()
}

async fn restore_copy(
    data_dir: &Path,
    db_path: &Path,
    file_name: &str,
) -> Result<Done, CommandError> {
    let copy = find_copy(data_dir, file_name)?;
    replace_database(db_path, &copy).await?;
    // Copies the library scan makes have no preferences; the current ones stay then.
    Ok(
        interface_of(&copy).map_or_else(Done::default, |interface| Done {
            clear: vec![InterfaceScope::Settings, InterfaceScope::Sound],
            interface,
            ..Done::default()
        }),
    )
}

async fn reset(db: &Database, data_dir: &Path, target: ResetTarget) -> Result<Done, CommandError> {
    let clear = if let Some(part) = target.part() {
        db.reset_part(part).await?;
        scopes(&BTreeSet::from([part]))
    } else {
        db.reset_everything().await?;
        forget_sign_in_files(data_dir);
        vec![InterfaceScope::Everything]
    };
    Ok(Done {
        clear,
        ..Done::default()
    })
}

async fn restore_backup(
    db: &Database,
    data_dir: &Path,
    file_name: &str,
    parts: &BTreeSet<BackupPart>,
    mode: RestoreMode,
) -> Result<Done, CommandError> {
    let file = data_dir.join(file_name);
    let restored = restore_backup_file(db, data_dir, file.clone(), parts.clone(), mode).await;
    let _ = std::fs::remove_file(&file);
    let restored = restored?;
    if parts.contains(&BackupPart::Favourites)
        && let Err(e) = db.reconcile_library().await
    {
        warn!("Regrouping the library after a restore failed: {e}");
    }
    Ok(Done {
        summary: Some(restored.summary),
        clear: match mode {
            RestoreMode::Add => Vec::new(),
            RestoreMode::Replace => scopes(parts),
        },
        interface: restored.interface,
    })
}

/// Fails while the listener's library waits to be brought back, so that no empty one takes its place.
fn ensure_library_in_place(db_path: &Path) -> Result<(), StorageError> {
    if !old_database_waits(db_path) {
        return Ok(());
    }
    Err(DomainError::Validation(
        "The library could not be put back after an interrupted restore. Nothing is lost: it is in \
         the same folder, with .previous at the end of its name. Close other programs that may use \
         it, then start Aura-Lune again."
            .to_string(),
    )
    .into())
}

/// Leaves what became of `job` for the UI, which reads it at the next start that works.
fn report(data_dir: &Path, job: PendingJob, done: Result<Done, CommandError>) {
    if let Err(e) = &done {
        warn!("Maintenance failed: {e}");
    }
    let error = done.as_ref().err().map(ToString::to_string);
    let done = done.unwrap_or_default();
    let result = MaintenanceResult {
        job,
        error,
        summary: done.summary,
        clear: done.clear,
        interface: done.interface,
    };
    if let Err(e) = put_result(data_dir, &result) {
        warn!("Could not keep the result of the maintenance: {e}");
    }
}

/// Opens the library, after keeping a copy when this version is about to update it. Without one the
/// update goes on: each of its steps is done as a whole or not at all.
async fn open_updated(data_dir: &Path, db_path: &Path) -> Result<Database, StorageError> {
    if let Err(e) = make_copy_before_update(data_dir).await {
        warn!("Updating the library without a safety copy: {e}");
    }
    Database::open(db_path).await
}

/// Opens the library database in `data_dir`. A job that fails changes nothing and is reported to
/// the UI; it is only a reason not to start when the library cannot be put back in its place.
pub async fn open_database(data_dir: &Path) -> Result<Database, StorageError> {
    let db_path = data_dir.join(DATABASE_FILE);
    if let Err(e) = finish_interrupted_swap(&db_path) {
        warn!("Could not tidy up after an interrupted restore: {e}");
    }
    // Before the job is taken: restoring a copy would remove the library that waits.
    ensure_library_in_place(&db_path)?;
    match take_job(data_dir) {
        Some(job) => open_after(job, data_dir, &db_path).await,
        None => open_updated(data_dir, &db_path).await,
    }
}

async fn open_after(
    job: PendingJob,
    data_dir: &Path,
    db_path: &Path,
) -> Result<Database, StorageError> {
    info!("Maintenance at startup: {job:?}");
    let (db, done) = match &job {
        PendingJob::RestoreCopy { file_name } => {
            let done = restore_copy(data_dir, db_path, file_name).await;
            if let Err(e) = ensure_library_in_place(db_path) {
                warn!("Could not undo a failed restore");
                report(data_dir, job, done);
                return Err(e);
            }
            (open_updated(data_dir, db_path).await?, done)
        }
        PendingJob::Reset { target } => {
            let db = open_updated(data_dir, db_path).await?;
            let done = reset(&db, data_dir, *target).await;
            (db, done)
        }
        PendingJob::RestoreBackup {
            file_name,
            parts,
            mode,
        } => {
            let db = open_updated(data_dir, db_path).await?;
            let done = restore_backup(&db, data_dir, file_name, parts, *mode).await;
            (db, done)
        }
    };
    report(data_dir, job, done);
    Ok(db)
}
