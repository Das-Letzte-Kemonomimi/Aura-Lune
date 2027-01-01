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

/// The library folders as they are once `folders` have joined them. Of these, anything that is not
/// a usable library folder (a file, `/`) is left out.
pub(in crate::commands) async fn scan_roots_with(
    db: &Database,
    folders: Vec<PathBuf>,
) -> Vec<PathBuf> {
    let usable = tokio::task::spawn_blocking(move || {
        let usable = folders
            .iter()
            .filter_map(|path| validate_library_folder(path).ok());
        usable.collect::<Vec<_>>()
    });
    let usable = usable.await.unwrap_or_default();
    usable
        .into_iter()
        .fold(load_scan_roots(db).await, merge_scan_roots)
}

/// Adds scanned folders to [`SETTING_LIBRARY_SCAN_ROOTS`]; folders inside them are dropped.
/// Anything that is not a usable library folder (a file, `/`) is ignored.
pub async fn remember_scan_roots(db: &Database, folders: Vec<PathBuf>) {
    let roots = scan_roots_with(db, folders).await;
    // Without a folder there is nothing to add to the setting.
    if roots.is_empty() {
        return;
    }
    if let Err(err) = save_scan_roots(db, &roots).await {
        warn!("Could not remember the library folder: {err}");
    }
}

pub(in crate::commands) async fn save_scan_roots(
    db: &Database,
    roots: &[PathBuf],
) -> Result<(), CommandError> {
    let encoded: Vec<String> = roots.iter().map(|r| r.display().to_string()).collect();
    let json = serde_json::to_string(&encoded)?;
    Ok(db
        .set_app_setting(SETTING_LIBRARY_SCAN_ROOTS, &json)
        .await?)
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
