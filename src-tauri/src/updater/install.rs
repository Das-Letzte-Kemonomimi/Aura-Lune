//! Installing a downloaded update: download with SHA-256 verification (logic in `crates/downloads`),
//! atomic replacement of the AppImage file and a restart through the launcher.

use super::{InstallKind, UPDATE_PROGRESS_EVENT, UpdateAsset};
use crate::commands::error::CommandError;
use downloads::{DownloadProvider, HttpDownloadProvider};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Emitter};

/// Minimum interval between progress events (ms), so the WebView is not flooded.
const PROGRESS_EMIT_INTERVAL_MS: u64 = 200;

/// Only https URLs belonging to GitHub are allowed (the releases page and the asset CDN).
pub fn validate_asset_url(url: &str) -> Result<(), CommandError> {
    let parsed =
        url::Url::parse(url).map_err(|_| CommandError::validation("Invalid update file URL"))?;
    let host = parsed.host_str().unwrap_or("");
    let allowed = ["github.com", "githubusercontent.com"]
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{d}")));
    if parsed.scheme() != "https" || !allowed {
        return Err(CommandError::validation(
            "The update file URL must point to GitHub over https",
        ));
    }
    Ok(())
}

/// Path of the work file next to the target AppImage (same file system → atomic `rename`).
pub fn staging_path(target: &Path) -> PathBuf {
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("auralune.AppImage");
    target.with_file_name(format!("{name}.update"))
}

/// Whether the file starts with the ELF signature (a type 2 AppImage is an ELF file).
pub fn looks_like_appimage(path: &Path) -> bool {
    crate::platform::updater::validate_asset_binary(path)
}

type Progress = Box<dyn Fn(u64, Option<u64>) + Send + Sync>;

/// Downloads `asset` with checksum verification and replaces `target`. The work file is removed on
/// every error; the running process keeps using the old file (the replacement is a `rename`).
pub async fn download_and_replace(
    app: &AppHandle,
    kind: InstallKind,
    asset: &UpdateAsset,
    expected_sha256: &str,
    target: &Path,
) -> Result<(), CommandError> {
    let started = std::time::Instant::now();
    let last_emit = Arc::new(AtomicU64::new(0));
    let progress_app = app.clone();
    let progress = Box::new(move |downloaded: u64, total: Option<u64>| {
        let elapsed = started.elapsed().as_millis() as u64;
        let finished = total.is_some_and(|t| downloaded >= t);
        let previous = last_emit.load(Ordering::Relaxed);
        if !finished && elapsed.saturating_sub(previous) < PROGRESS_EMIT_INTERVAL_MS {
            return;
        }
        last_emit.store(elapsed, Ordering::Relaxed);
        let _ = progress_app.emit(
            UPDATE_PROGRESS_EVENT,
            serde_json::json!({ "downloaded": downloaded, "total": total }),
        );
    });
    install_asset(kind, asset, expected_sha256, target, Some(progress)).await
}

/// Refuses an address outside GitHub before it touches a file or the network.
async fn install_asset(
    kind: InstallKind,
    asset: &UpdateAsset,
    expected_sha256: &str,
    target: &Path,
    progress: Option<Progress>,
) -> Result<(), CommandError> {
    validate_asset_url(&asset.url)?;
    fetch_and_replace(kind, &asset.url, expected_sha256, target, progress).await
}

/// Does not check the address: call [`install_asset`] instead. Separate only so that the tests can
/// download from a local server.
async fn fetch_and_replace(
    kind: InstallKind,
    url: &str,
    expected_sha256: &str,
    target: &Path,
    progress: Option<Progress>,
) -> Result<(), CommandError> {
    let staging = staging_path(target);
    let _ = tokio::fs::remove_file(&staging).await;

    HttpDownloadProvider::new()
        .download(
            url,
            &staging,
            Some(expected_sha256),
            Arc::new(AtomicBool::new(false)),
            progress,
        )
        .await?;

    let result = crate::platform::updater::finalize_install(kind, &staging, target).await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&staging).await;
    }
    result
}

/// What to start the new version with: the `~/.local/bin/auralune` launcher (handles missing FUSE),
/// the AppImage itself, or the staged Windows update payload.
pub fn restart_target(
    kind: InstallKind,
    home: Option<&Path>,
    appimage: Option<&str>,
) -> Option<PathBuf> {
    crate::platform::updater::restart_target(kind, home, appimage)
}

/// Starts a new instance in the background (in its own process group) after waiting for exit /
/// lock release so the `single-instance` lock and file handles are gone before launch.
pub fn spawn_detached_restart(kind: InstallKind, target: &Path) -> Result<(), CommandError> {
    crate::platform::updater::spawn_detached_restart(kind, target)
}

#[cfg(test)]
#[path = "install_test.rs"]
mod tests;
