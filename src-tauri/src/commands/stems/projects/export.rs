//! Exports a stem project as a ZIP archive.

use super::*;

/// Packages project stems and metadata into a ZIP file.
#[tauri::command]
pub async fn export_stem_project_zip(
    project_id: i64,
    export_path: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let resolved = super::super::super::paths::ensure_writable_async(export_path).await?;
    let target = resolved.to_string_lossy().into_owned();
    let project = state
        .db
        .get_stem_project(project_id)
        .await?
        .ok_or_else(|| {
            CommandError::not_found(format!("Project with ID {project_id} not found"))
        })?;

    tokio::task::spawn_blocking(move || {
        let proj_dir = get_stem_projects_cache_dir().join(project_id.to_string());
        if !proj_dir.exists() {
            return Err(CommandError::not_found(
                "The project's stem directory does not exist on disk",
            ));
        }

        let json_str = serde_json::to_string_pretty(&project)?;
        std::fs::write(proj_dir.join("project.json"), json_str)
            .map_err(|e| CommandError::from(e).context("Failed to write project.json"))?;

        // Pack into a fresh temp file with the workspace `zip` crate (no external `zip` CLI)
        // and replace the target only on success (no old entries or half-written files).
        let staged = StagedFile::beside(Path::new(&target));
        {
            let file = std::fs::File::create(staged.path())
                .map_err(|e| CommandError::from(e).context("Failed to create ZIP archive"))?;
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for entry in walkdir::WalkDir::new(&proj_dir).follow_links(false) {
                let entry = entry.map_err(|e| {
                    CommandError::new(
                        super::super::super::error::ErrorCode::Io,
                        format!("Failed to read project folder: {e}"),
                    )
                })?;
                let path = entry.path();
                if path == proj_dir || !entry.file_type().is_file() {
                    continue;
                }
                let rel = path.strip_prefix(&proj_dir).map_err(|e| {
                    CommandError::internal(format!("Failed to compute archive path: {e}"))
                })?;
                let name = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                zip.start_file(&name, options).map_err(|e| {
                    CommandError::new(
                        super::super::super::error::ErrorCode::Io,
                        format!("ZIP packing error: {e}"),
                    )
                })?;
                let mut src = std::fs::File::open(path)
                    .map_err(|e| CommandError::from(e).context("Failed to read project file"))?;
                std::io::copy(&mut src, &mut zip)
                    .map_err(|e| CommandError::from(e).context("ZIP packing error"))?;
            }
            let file = zip.finish().map_err(|e| {
                CommandError::new(
                    super::super::super::error::ErrorCode::Io,
                    format!("ZIP packing error: {e}"),
                )
            })?;
            file.sync_all()
                .map_err(|e| CommandError::from(e).context("Failed to flush ZIP archive"))?;
        }
        staged
            .persist(Path::new(&target))
            .map_err(|e| CommandError::from(e).context("Failed to write the ZIP archive"))?;

        Ok(target)
    })
    .await?
}
