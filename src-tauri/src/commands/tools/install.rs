//! Verified installs of app-managed tools: SHA-256 checked download from GitHub releases,
//! optional single-entry zip extraction, `--version` self-check, atomic rename into place,
//! and a small manifest recording which release asset each managed binary came from.

use super::ToolId;
use super::versions::{
    deno_archive_entry_for, deno_asset_name_for, version_token, ytdlp_asset_name_for,
};
use crate::commands::error::{CommandError, ErrorCode};
use crate::platform::TargetOs;
use crate::updater::check::parse_sha256sums;
use crate::updater::install::validate_asset_url;
use downloads::{DownloadProvider, HttpDownloadProvider};
use metadata::http::{build_client, send_with_retry};
use metadata::net_guard::ensure_public_https_url;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Emitted while a tool downloads: `{ tool, downloaded, total }`.
pub const TOOL_INSTALL_PROGRESS_EVENT: &str = "auralune://tool-install-progress";

const YTDLP_RELEASE_BASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const DENO_RELEASE_BASE: &str = "https://github.com/denoland/deno/releases/latest/download";
const MAX_CHECKSUMS_BYTES: u64 = 256 * 1024;
/// Upper bound for the extracted Deno binary (about 130 MB today).
const MAX_EXTRACTED_BYTES: u64 = 512 * 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);
/// A first run of a fresh binary can be slow (onefile unpacking, cold page cache).
const SELF_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const PROGRESS_MIN_INTERVAL_MS: u64 = 100;
const MANIFEST_FILE: &str = "tools.json";

static MUTATION_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static STAGING_SEQ: AtomicU64 = AtomicU64::new(1);

/// Serializes installs and removals so two of them never race on `data_dir/bin`.
pub fn mutation_lock() -> &'static tokio::sync::Mutex<()> {
    MUTATION_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Where a tool comes from on GitHub and how to unpack it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallSpec {
    pub tool: ToolId,
    pub asset_name: &'static str,
    pub asset_url: String,
    pub checksum_url: String,
    /// `Some(entry)` when the asset is a zip holding the binary as `entry`.
    pub archive_entry: Option<&'static str>,
}

/// Builds the release spec for `tool` on a target OS and CPU architecture.
pub fn install_spec_for(
    tool: ToolId,
    os: TargetOs,
    arch: &str,
) -> Result<InstallSpec, CommandError> {
    let unsupported = || {
        CommandError::validation(format!(
            "{} cannot be installed automatically on this platform ({arch})",
            tool.label()
        ))
    };
    match tool {
        ToolId::YtDlp => {
            let asset_name = ytdlp_asset_name_for(os, arch).ok_or_else(unsupported)?;
            Ok(InstallSpec {
                tool,
                asset_name,
                asset_url: format!("{YTDLP_RELEASE_BASE}/{asset_name}"),
                checksum_url: format!("{YTDLP_RELEASE_BASE}/SHA2-256SUMS"),
                archive_entry: None,
            })
        }
        ToolId::Deno => {
            let asset_name = deno_asset_name_for(os, arch).ok_or_else(unsupported)?;
            Ok(InstallSpec {
                tool,
                asset_name,
                asset_url: format!("{DENO_RELEASE_BASE}/{asset_name}"),
                checksum_url: format!("{DENO_RELEASE_BASE}/{asset_name}.sha256sum"),
                archive_entry: Some(deno_archive_entry_for(os)),
            })
        }
    }
}

/// Builds the release spec for `tool` on the compiled OS and given CPU architecture.
pub fn install_spec(tool: ToolId, arch: &str) -> Result<InstallSpec, CommandError> {
    install_spec_for(tool, TargetOs::CURRENT, arch)
}

/// One managed binary's origin, as recorded in `data_dir/bin/tools.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestEntry {
    /// SHA-256 of the release asset (the binary for yt-dlp, the zip for Deno).
    pub asset_sha256: String,
    pub version: Option<String>,
    pub installed_at_ms: u64,
}

/// Installed tools keyed by `ToolId::binary_name()`.
pub type ToolsManifest = HashMap<String, ManifestEntry>;

pub fn read_manifest(data_dir: &Path) -> ToolsManifest {
    let path = crate::setup::managed_tools_dir_in(data_dir).join(MANIFEST_FILE);
    std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_manifest(data_dir: &Path, manifest: &ToolsManifest) -> Result<(), CommandError> {
    let path = crate::setup::managed_tools_dir_in(data_dir).join(MANIFEST_FILE);
    let body = serde_json::to_vec_pretty(manifest)
        .map_err(|e| CommandError::internal(format!("Failed to encode tools manifest: {e}")))?;
    crate::fs_util::write_atomic(&path, body)
        .map_err(|e| CommandError::from(e).context("Failed to save tools manifest"))
}

/// Fetches the published SHA-256 for `spec.asset_name` (size-capped, GitHub-only).
pub async fn fetch_expected_sha256(
    client: &reqwest::Client,
    spec: &InstallSpec,
) -> Result<String, CommandError> {
    validate_asset_url(&spec.checksum_url)?;
    ensure_public_https_url(&spec.checksum_url).await?;
    let network = |msg: String| CommandError::new(ErrorCode::Network, msg);
    let label = spec.tool.label();

    let mut resp = send_with_retry(client.get(&spec.checksum_url))
        .await
        .map_err(|e| network(format!("Failed to fetch {label} checksums: {e}")))?;
    if !resp.status().is_success() {
        return Err(network(format!(
            "Failed to download {label} checksums (HTTP {})",
            resp.status()
        )));
    }
    let too_large = || network(format!("{label} checksum file exceeded the size limit"));
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_CHECKSUMS_BYTES)
    {
        return Err(too_large());
    }
    let mut raw = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| network(format!("Failed to read {label} checksums: {e}")))?
    {
        if (raw.len() + chunk.len()) as u64 > MAX_CHECKSUMS_BYTES {
            return Err(too_large());
        }
        raw.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&raw);
    parse_sha256sums(&body, spec.asset_name).ok_or_else(|| {
        CommandError::validation(format!(
            "{label} checksums did not contain a valid entry for {}",
            spec.asset_name
        ))
    })
}

/// Fetches the latest published SHA-256 for `tool` on this machine's architecture.
pub async fn fetch_latest_sha256(tool: ToolId) -> Result<String, CommandError> {
    let spec = install_spec(tool, std::env::consts::ARCH)?;
    fetch_expected_sha256(
        &build_client(FETCH_TIMEOUT).map_err(metadata::MetadataError::from)?,
        &spec,
    )
    .await
}

/// Removes staging files on every exit path unless the install committed them.
struct StagingFiles(Vec<PathBuf>);

impl Drop for StagingFiles {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[derive(Clone, Serialize)]
struct ProgressPayload {
    tool: ToolId,
    downloaded: u64,
    total: Option<u64>,
}

/// Progress callback for `install_tool`: `(downloaded, total)` in bytes.
pub type ProgressCallback = Box<dyn Fn(u64, Option<u64>) + Send + Sync>;

/// Emits `auralune://tool-install-progress`, throttled to about 10 Hz.
pub fn progress_emitter(app: AppHandle, tool: ToolId) -> ProgressCallback {
    let last_emit_ms = AtomicU64::new(0);
    Box::new(move |downloaded, total| {
        let now = crate::commands::tools::now_ms();
        let finished = total.is_some_and(|t| downloaded >= t);
        let last = last_emit_ms.load(Ordering::Relaxed);
        if !finished && now.saturating_sub(last) < PROGRESS_MIN_INTERVAL_MS {
            return;
        }
        last_emit_ms.store(now, Ordering::Relaxed);
        let _ = app.emit(
            TOOL_INSTALL_PROGRESS_EVENT,
            ProgressPayload {
                tool,
                downloaded,
                total,
            },
        );
    })
}

/// Copies the single `entry` out of `archive` into `dest`, refusing entries over the size cap.
pub fn extract_zip_entry(archive: &Path, entry: &str, dest: &Path) -> Result<(), CommandError> {
    let file = std::fs::File::open(archive)
        .map_err(|e| CommandError::from(e).context("Failed to open the downloaded archive"))?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| CommandError::validation(format!("Invalid zip archive: {e}")))?;
    let mut inner = zip.by_name(entry).map_err(|e| {
        CommandError::validation(format!("The archive does not contain '{entry}': {e}"))
    })?;
    if inner.size() > MAX_EXTRACTED_BYTES {
        return Err(CommandError::validation(format!(
            "'{entry}' in the archive exceeds the size limit"
        )));
    }
    let mut out = std::fs::File::create(dest)
        .map_err(|e| CommandError::from(e).context("Failed to create the extracted binary"))?;
    let mut limited = (&mut inner).take(MAX_EXTRACTED_BYTES + 1);
    let copied = std::io::copy(&mut limited, &mut out)
        .map_err(|e| CommandError::from(e).context("Failed to extract the archive"))?;
    if copied > MAX_EXTRACTED_BYTES {
        return Err(CommandError::validation(format!(
            "'{entry}' in the archive exceeds the size limit"
        )));
    }
    out.sync_all()
        .map_err(|e| CommandError::from(e).context("Failed to write the extracted binary"))
}

/// Runs `<binary> --version` and returns the version token it reports.
async fn self_check(path: &Path, label: &str) -> Result<Option<String>, CommandError> {
    let mut cmd = crate::setup::host_tokio_command(path);
    cmd.arg("--version").kill_on_drop(true);
    let output = tokio::time::timeout(SELF_CHECK_TIMEOUT, cmd.output())
        .await
        .map_err(|_| CommandError::validation(format!("{label} timed out during its self-check")))?
        .map_err(|e| CommandError::from(e).context(format!("Failed to run {label}")))?;
    if !output.status.success() {
        return Err(CommandError::validation(format!(
            "{label} failed its self-check (--version)"
        )));
    }
    Ok(version_token(&String::from_utf8_lossy(&output.stdout)))
}

/// Downloads, verifies and installs the latest release of `tool` into `data_dir/bin`.
pub async fn install_tool(
    data_dir: &Path,
    tool: ToolId,
    progress: Option<ProgressCallback>,
) -> Result<(), CommandError> {
    let spec = install_spec(tool, std::env::consts::ARCH)?;
    let label = tool.label();
    validate_asset_url(&spec.asset_url)?;
    ensure_public_https_url(&spec.asset_url).await?;
    let expected_sha256 = fetch_expected_sha256(
        &build_client(FETCH_TIMEOUT).map_err(metadata::MetadataError::from)?,
        &spec,
    )
    .await?;

    let _guard = mutation_lock().lock().await;
    let bin_dir = crate::setup::managed_tools_dir_in(data_dir);
    tokio::fs::create_dir_all(&bin_dir)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to create the tools directory"))?;
    let target = bin_dir.join(tool.executable_name());
    let seq = STAGING_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let ext = crate::platform::env::executable_extension();
    let download_path = bin_dir.join(format!("{}.download.{pid}.{seq}", tool.binary_name()));
    // Preserve executable extension (`.exe` on Windows) so `self_check` can launch it.
    let staged_bin = bin_dir.join(format!("{}.staging.{pid}.{seq}{ext}", tool.binary_name()));
    let staging = StagingFiles(vec![download_path.clone(), staged_bin.clone()]);

    HttpDownloadProvider::new()
        .download(
            &spec.asset_url,
            &download_path,
            Some(&expected_sha256),
            Arc::new(AtomicBool::new(false)),
            progress,
        )
        .await
        .map_err(|e| CommandError::from(e).context(format!("Failed to download {label}")))?;

    match spec.archive_entry {
        Some(entry) => {
            let (archive, dest) = (download_path.clone(), staged_bin.clone());
            tokio::task::spawn_blocking(move || extract_zip_entry(&archive, entry, &dest))
                .await
                .map_err(|e| CommandError::internal(format!("Extraction task failed: {e}")))??;
        }
        None => tokio::fs::rename(&download_path, &staged_bin)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to stage the download"))?,
    }

    crate::platform::env::mark_executable(&staged_bin, label).await?;

    let version = self_check(&staged_bin, label).await?;
    crate::platform::env::replace_executable_file(&staged_bin, &target, label).await?;
    drop(staging);

    let data = data_dir.to_path_buf();
    let entry = ManifestEntry {
        asset_sha256: expected_sha256,
        version: version.clone(),
        installed_at_ms: crate::commands::tools::now_ms(),
    };
    tokio::task::spawn_blocking(move || {
        let mut manifest = read_manifest(&data);
        manifest.insert(tool.binary_name().to_string(), entry);
        write_manifest(&data, &manifest)
    })
    .await
    .map_err(|e| CommandError::internal(format!("Manifest task failed: {e}")))??;

    tracing::info!(
        tool = label,
        version = version.as_deref().unwrap_or("unknown"),
        "Installed app-managed tool"
    );
    Ok(())
}

/// Deletes the app-managed copy of `tool` (system installs are never touched).
pub async fn remove_tool(data_dir: &Path, tool: ToolId) -> Result<(), CommandError> {
    let _guard = mutation_lock().lock().await;
    let target = crate::setup::managed_tools_dir_in(data_dir).join(tool.executable_name());
    match tokio::fs::remove_file(&target).await {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(CommandError::from(e)
                .context(format!("Failed to remove the managed {}", tool.label())));
        }
    }
    let data = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut manifest = read_manifest(&data);
        if manifest.remove(tool.binary_name()).is_none() {
            return Ok(());
        }
        write_manifest(&data, &manifest)
    })
    .await
    .map_err(|e| CommandError::internal(format!("Manifest task failed: {e}")))?
}
