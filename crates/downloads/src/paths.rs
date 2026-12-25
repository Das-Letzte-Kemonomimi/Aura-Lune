//! Where downloads may be written, and temporary files.

use super::*;
use metadata::fs_util::resolve_for_write;

/// Checks a download target against the shared `domain::paths::check_write_target` rules:
/// an absolute path, no `..`, outside system directories and hidden `$HOME` entries
/// (except the app's data/cache directories, where AI models go).
///
/// Returns the path to write to, with the links of its folder resolved. The rules hold for both
/// spellings. A link as the file itself stays: the finished download replaces it.
pub fn validate_safe_destination_path(path: &Path) -> Result<PathBuf, DownloadError> {
    let homes: Vec<PathBuf> = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .into_iter()
        .flat_map(with_resolved)
        .collect();
    let mut roots = app_roots(&homes);
    // As given first: resolving would hide a `..`.
    check(path, &homes, &roots)?;

    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(DownloadError::PathTraversal(format!(
            "Path not allowed {}: no file name",
            path.display()
        )));
    };
    let resolved = resolve_for_write(parent)?.join(name);
    // Users move the app folder or the large ones in it to another disk with a link.
    let linked: Vec<PathBuf> = roots
        .iter()
        .flat_map(|root| [root.clone(), root.join("models"), root.join("bin")])
        .filter_map(|dir| resolve_for_write(&dir).ok())
        .collect();
    roots.extend(linked);
    check(&resolved, &homes, &roots)?;
    Ok(resolved)
}

fn check(path: &Path, homes: &[PathBuf], roots: &[PathBuf]) -> Result<(), DownloadError> {
    let homes: Vec<&Path> = homes.iter().map(PathBuf::as_path).collect();
    let roots: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
    domain::paths::check_write_target(path, &homes, &roots)
        .map_err(|e| DownloadError::PathTraversal(e.to_string()))
}

/// The app's own data and cache directories.
#[cfg(windows)]
fn app_roots(_homes: &[PathBuf]) -> Vec<PathBuf> {
    ["LOCALAPPDATA", "APPDATA"]
        .iter()
        .filter_map(|var| std::env::var_os(var).map(PathBuf::from))
        .flat_map(with_resolved)
        .flat_map(|base| [base.join("auralune"), base.join("com.auralune.player")])
        .collect()
}

/// The app's own data and cache directories.
#[cfg(not(windows))]
fn app_roots(homes: &[PathBuf]) -> Vec<PathBuf> {
    [
        ("XDG_DATA_HOME", ".local/share"),
        ("XDG_CACHE_HOME", ".cache"),
    ]
    .iter()
    .flat_map(|(var, fallback)| {
        // The XDG variable plus the fixed location in $HOME: `install.sh` always installs the
        // AppImage into `~/.local/share/auralune`, regardless of `XDG_DATA_HOME`.
        std::env::var_os(var)
            .map(PathBuf::from)
            .into_iter()
            .chain(homes.iter().map(move |h| h.join(fallback)))
    })
    .flat_map(with_resolved)
    // AI models, the stem cache, and the managed AppImage live in `<base>/auralune/...`
    // (audio_engine::model_manager, updater), and Tauri data lives in `<base>/com.auralune.player`.
    .flat_map(|base| [base.join("auralune"), base.join("com.auralune.player")])
    .collect()
}

/// `dir` as given, plus its symlink-free form. Destinations arrive in either one where the
/// home directory is reached through a link (`/home` -> `/var/home`).
fn with_resolved(dir: PathBuf) -> impl Iterator<Item = PathBuf> {
    let resolved = dir
        .canonicalize()
        .ok()
        .map(domain::paths::strip_verbatim_prefix);
    std::iter::once(dir).chain(resolved)
}

/// Removes the given file on drop, unless [`TempFileGuard::disarm`] was called.
pub(super) struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    pub(super) fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    pub(super) fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}
