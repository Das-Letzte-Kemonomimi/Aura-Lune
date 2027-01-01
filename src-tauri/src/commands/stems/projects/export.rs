//! Exports a stem project as a ZIP archive.

use super::*;
use crate::commands::error::ErrorCode;
use crate::commands::paths::ensure_writable_async;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Packages project stems and metadata into a ZIP file.
#[tauri::command]
pub async fn export_stem_project_zip(
    project_id: i64,
    export_path: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let target = ensure_writable_async(export_path).await?;
    let project = require_project(&state, project_id).await?;
    state
        .try_blocking(move |_| {
            let project_dir = get_stem_projects_cache_dir().join(project_id.to_string());
            if !project_dir.exists() {
                return Err(CommandError::not_found(
                    "The project's stem directory does not exist on disk",
                ));
            }
            let json = serde_json::to_string_pretty(&project)?;
            std::fs::write(project_dir.join("project.json"), json)
                .map_err(|e| CommandError::from(e).context("Failed to write project.json"))?;

            // Into a fresh temp file that replaces the target only on success (no old entries or
            // half-written files).
            let staged = StagedFile::beside(&target);
            write_zip(&project_dir, staged.path())?;
            staged
                .persist(&target)
                .map_err(|e| CommandError::from(e).context("Failed to write the ZIP archive"))?;
            Ok(target.to_string_lossy().into_owned())
        })
        .await
}

/// Packs every file below `folder` into a new archive at `target`.
fn write_zip(folder: &Path, target: &Path) -> Result<(), CommandError> {
    let file = std::fs::File::create(target)
        .map_err(|e| CommandError::from(e).context("Failed to create ZIP archive"))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for entry in walkdir::WalkDir::new(folder).follow_links(false) {
        let entry = entry.map_err(|e| {
            let message = format!("Failed to read project folder: {e}");
            CommandError::new(ErrorCode::Io, message)
        })?;
        if !entry.file_type().is_file() {
            continue;
        }
        let inside = entry
            .path()
            .strip_prefix(folder)
            .map_err(|e| CommandError::internal(format!("Failed to compute archive path: {e}")))?;
        let parts: Vec<_> = inside.iter().map(|part| part.to_string_lossy()).collect();
        zip.start_file(parts.join("/"), options)?;
        let mut source = std::fs::File::open(entry.path())
            .map_err(|e| CommandError::from(e).context("Failed to read project file"))?;
        std::io::copy(&mut source, &mut zip)
            .map_err(|e| CommandError::from(e).context("ZIP packing error"))?;
    }
    zip.finish()?
        .sync_all()
        .map_err(|e| CommandError::from(e).context("Failed to flush ZIP archive"))
}
