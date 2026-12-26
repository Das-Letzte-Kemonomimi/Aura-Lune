//! Conversion of audio files to another format, also of a part of a song (A-B loop).

use super::error::CommandError;
use super::library_files::{
    LibraryFiles, is_library_file, library_has_picked_file, looks_like_same_file, path_key,
};
use super::paths;
use crate::AppState;
use audio_engine::{Transcoder, WhenTaken};
use domain::paths::{is_picked_portal_file, numbered_path};
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange};
use serde::Serialize;
use std::path::{Path, PathBuf};
use storage::Database;
use tauri::{Emitter, Manager, State};
use tracing::{info, warn};

/// How many numbered names are tried before giving up.
const MAX_NUMBERED_NAMES: u32 = 999;

/// What to convert, and where to.
pub struct ExportJob {
    pub input_path: String,
    pub output_path: String,
    pub format: ExportFormat,
    pub dsp_settings: Option<DspExportSettings>,
    pub time_range: Option<TimeRange>,
    /// The user agreed to replace the file at `output_path`.
    pub allow_overwrite: bool,
}

/// What is at the output path of an export (`ExportTarget` in `src/utils/transcodeRequest.ts`).
/// `free_path` is a name next to it that no file has. There is none for a single file picked through
/// the Flatpak document portal: a file under another name would never reach the user.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ExportTarget {
    Free,
    /// A file that may be replaced if the user agrees.
    Exists {
        free_path: Option<String>,
    },
    /// The source, a file of a library track or a merged copy. Never replaced.
    Protected {
        free_path: Option<String>,
    },
}

fn is_remote(path: &str) -> bool {
    path.starts_with("http://") || path.starts_with("https://")
}

/// The file at an output path, by every name that the library may know it by.
struct TakenPath {
    source: PathBuf,
    spelled: String,
    resolved: String,
    /// A single file picked through the document portal, which may have other paths too.
    is_picked: bool,
}

impl TakenPath {
    /// Whether the file has to be kept: it is the source or belongs to the library.
    async fn is_protected(&self, db: &Database) -> Result<bool, CommandError> {
        let source = path_key(&self.source.to_string_lossy());
        if source == path_key(&self.resolved) {
            return Ok(true);
        }
        if self.is_picked && self.is_known_by_another_path(db).await? {
            return Ok(true);
        }
        let files = LibraryFiles::read(db).await?;
        Ok(is_library_file(db, &files, None, &self.spelled, &self.resolved).await?)
    }

    async fn is_known_by_another_path(&self, db: &Database) -> Result<bool, CommandError> {
        let (source, picked) = (self.source.clone(), PathBuf::from(&self.resolved));
        let target = picked.clone();
        let is_source =
            tokio::task::spawn_blocking(move || looks_like_same_file(&source, &target)).await?;
        Ok(is_source || library_has_picked_file(db, picked).await?)
    }
}

/// [`paths::ensure_exportable`] off the async threads.
async fn ensure_exportable(chosen: &str) -> Result<PathBuf, CommandError> {
    let chosen = PathBuf::from(chosen);
    tokio::task::spawn_blocking(move || paths::ensure_exportable(&chosen)).await?
}

/// The first of `Song (2).opus`, `Song (3).opus`, … that no file has.
fn find_free_path(path: &Path) -> Result<PathBuf, CommandError> {
    (2..=MAX_NUMBERED_NAMES)
        .map(|number| numbered_path(path, number))
        .find(|candidate| {
            std::fs::symlink_metadata(candidate)
                .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        })
        .ok_or_else(|| CommandError::validation("No free name found next to the target file"))
}

/// Looks at the output path of an export without changing anything. `is_picked_file` is
/// [`is_picked_portal_file`]; tests have no portal and pass their own.
pub async fn inspect_export_target(
    db: &Database,
    input_path: &str,
    output_path: &str,
    is_picked_file: fn(&Path) -> bool,
) -> Result<ExportTarget, CommandError> {
    let resolved = ensure_exportable(output_path).await?;
    if !tokio::fs::try_exists(&resolved).await? {
        return Ok(ExportTarget::Free);
    }
    let input = audio_engine::uri::local_path(input_path);
    let output = PathBuf::from(output_path);
    let is_picked = is_picked_file(&resolved);
    // The source may be missing or not a file: the export itself reports that.
    let (source, free_path) = tokio::task::spawn_blocking(move || {
        let source = input.canonicalize().unwrap_or(input);
        let free_path = (!is_picked).then(|| find_free_path(&output)).transpose()?;
        Ok::<_, CommandError>((source, free_path))
    })
    .await??;
    let taken = TakenPath {
        source,
        spelled: output_path.to_string(),
        resolved: resolved.to_string_lossy().into_owned(),
        is_picked,
    };
    let free_path = free_path.map(|path| path.to_string_lossy().into_owned());
    if taken.is_protected(db).await? {
        return Ok(ExportTarget::Protected { free_path });
    }
    Ok(ExportTarget::Exists { free_path })
}

/// Converts a file and returns where the result was saved. `progress` gets the percentage, the
/// position and the duration in ms.
///
/// A file at the output path is only replaced with `allow_overwrite`, and never one of the library
/// or the source: the export is then refused. If the file appears or joins the library only during
/// the export, the finished one gets a free name instead, as in `Song (2).opus`. A single file from
/// the document portal has no other name, so the export fails then. For `is_picked_file` see
/// [`inspect_export_target`].
pub async fn export_audio<F>(
    db: &Database,
    job: ExportJob,
    is_picked_file: fn(&Path) -> bool,
    progress: F,
) -> Result<PathBuf, CommandError>
where
    F: Fn(f64, u64, u64) + Send + 'static,
{
    let input = if is_remote(&job.input_path) {
        PathBuf::from(&job.input_path)
    } else {
        let input = audio_engine::uri::local_path(&job.input_path);
        paths::ensure_readable_async(input, paths::AUDIO_EXTENSIONS).await?
    };
    let output = ensure_exportable(&job.output_path).await?;
    let taken = TakenPath {
        source: input.clone(),
        spelled: job.output_path.clone(),
        resolved: output.to_string_lossy().into_owned(),
        is_picked: is_picked_file(&output),
    };
    if tokio::fs::try_exists(&output).await? {
        if taken.is_protected(db).await? {
            return Err(CommandError::validation(
                "The target file is the source or belongs to a song of the library",
            ));
        }
        if !job.allow_overwrite {
            return Err(CommandError::validation("The target file already exists"));
        }
    }
    info!("Exporting '{}' -> '{}'", input.display(), output.display());

    let db = db.clone();
    let runtime = tokio::runtime::Handle::current();
    // The library may have taken the file in since the check above.
    let when_taken = move || {
        let may_replace = job.allow_overwrite
            && !runtime
                .block_on(taken.is_protected(&db))
                .unwrap_or_else(|e| {
                    warn!("Keeping the file at the export path, the library cannot be read: {e}");
                    true
                });
        match (may_replace, taken.is_picked) {
            (true, _) => WhenTaken::Replace,
            (false, false) => WhenTaken::AddNumber,
            (false, true) => WhenTaken::Fail,
        }
    };
    tokio::task::spawn_blocking(move || {
        let written = Transcoder::transcode_with_dsp_and_progress(
            &input,
            &output,
            job.format,
            job.dsp_settings.as_ref(),
            job.time_range.as_ref(),
            when_taken,
            Some(progress),
        )?;
        Ok(paths::in_chosen_folder(
            &PathBuf::from(job.output_path),
            written,
        ))
    })
    .await?
}

/// Tells the UI whether it has to ask before exporting to `output_path`.
#[tauri::command]
pub async fn check_export_target(
    input_path: String,
    output_path: String,
    state: State<'_, AppState>,
) -> Result<ExportTarget, CommandError> {
    inspect_export_target(&state.db, &input_path, &output_path, is_picked_portal_file).await
}

/// Converts a file and returns where the result was saved. An existing file at `output_path` is
/// replaced only with `allow_overwrite`, and never one that belongs to a library track.
#[tauri::command]
pub async fn transcode_file(
    app_handle: tauri::AppHandle,
    input_path: String,
    output_path: String,
    format: ExportFormat,
    dsp_settings: Option<DspExportSettings>,
    time_range: Option<TimeRange>,
    allow_overwrite: Option<bool>,
) -> Result<String, CommandError> {
    let db = app_handle.state::<AppState>().db.clone();
    let job = ExportJob {
        input_path,
        output_path,
        format,
        dsp_settings,
        time_range,
        allow_overwrite: allow_overwrite.unwrap_or(false),
    };
    let written = export_audio(
        &db,
        job,
        is_picked_portal_file,
        move |percent, position_ms, duration_ms| {
            let _ = app_handle.emit(
                "transcode_progress",
                serde_json::json!({
                    "percent": percent,
                    "position_ms": position_ms,
                    "duration_ms": duration_ms,
                }),
            );
        },
    )
    .await?;
    Ok(written.to_string_lossy().into_owned())
}
