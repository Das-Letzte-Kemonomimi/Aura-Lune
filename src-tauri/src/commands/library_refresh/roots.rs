//! The library folders the user scanned.

use super::*;

pub use library::SETTING_LIBRARY_SCAN_ROOTS;

pub(crate) async fn load_scan_roots(db: &Database) -> Vec<PathBuf> {
    db.get_app_setting(SETTING_LIBRARY_SCAN_ROOTS)
        .await
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|s| domain::paths::strip_verbatim_prefix(PathBuf::from(s)))
        .collect()
}

/// Those of `folders` that may join the library, in canonical form. Anything else (a file, `/`) is
/// left out.
async fn usable_folders(folders: Vec<PathBuf>) -> Vec<PathBuf> {
    tokio::task::spawn_blocking(move || {
        folders
            .iter()
            .filter_map(|path| validate_library_folder(path).ok())
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// The library folders as they are once `folders` have joined them.
pub(in crate::commands) async fn scan_roots_with(
    db: &Database,
    folders: Vec<PathBuf>,
) -> Vec<PathBuf> {
    usable_folders(folders)
        .await
        .into_iter()
        .fold(load_scan_roots(db).await, merge_scan_roots)
}

/// Adds scanned folders to [`SETTING_LIBRARY_SCAN_ROOTS`]; folders inside them are dropped.
/// Anything that is not a usable library folder (a file, `/`) is ignored.
pub async fn remember_scan_roots(db: &Database, folders: Vec<PathBuf>) {
    let usable = usable_folders(folders).await;
    if usable.is_empty() {
        return;
    }
    let roots = usable
        .into_iter()
        .fold(load_scan_roots(db).await, merge_scan_roots);
    if let Err(err) = save_scan_roots(db, &roots).await {
        warn!("Could not remember the library folder: {err}");
    }
}

pub(in crate::commands) async fn save_scan_roots(
    db: &Database,
    roots: &[PathBuf],
) -> Result<(), CommandError> {
    let encoded: Vec<String> = roots.iter().map(|r| r.display().to_string()).collect();
    let json =
        serde_json::to_string(&encoded).map_err(|e| CommandError::internal(e.to_string()))?;
    db.set_app_setting(SETTING_LIBRARY_SCAN_ROOTS, &json)
        .await?;
    Ok(())
}

/// The canonical form of a folder that may join the library: an existing directory given by an
/// absolute, UTF-8 path, other than `/`. Blocking.
pub fn validate_library_folder(path: &Path) -> Result<PathBuf, CommandError> {
    if !path.is_absolute() {
        return Err(CommandError::validation(
            "A library folder needs an absolute path",
        ));
    }
    let canonical = domain::paths::strip_verbatim_prefix(path.canonicalize()?);
    if !canonical.is_dir() {
        return Err(CommandError::validation(
            "A library folder must be a directory",
        ));
    }
    if canonical.parent().is_none() || canonical.to_str().is_none() {
        return Err(CommandError::validation(
            "This folder cannot be added to the library",
        ));
    }
    Ok(canonical)
}

/// Adds `root` unless a stored folder already contains it, and drops stored folders inside it.
pub fn merge_scan_roots(mut roots: Vec<PathBuf>, root: PathBuf) -> Vec<PathBuf> {
    if roots.iter().any(|r| root.starts_with(r)) {
        return roots;
    }
    roots.retain(|r| !r.starts_with(&root));
    roots.push(root);
    roots.sort();
    roots
}
