//! Downloads of legal audio sources.
//!
//! Safety rules:
//! - Downloads only from legal, open and direct audio sources (direct HTTP/HTTPS, Creative Commons, Archive.org, legal podcasts/streams).
//! - No circumvention of DRM, paywalls or restrictions.
//! - Every destination path is normalised and protected against path traversal (../).
//! - Downloads go to a temporary file (`.auralune_tmp_*`), which is moved atomically (`fs::rename`) only after successful verification.
//! - Optional on-the-fly SHA-256 checksum verification.

use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tracing::info;

#[derive(Debug, Error)]
pub enum DownloadError {
    #[error("HTTP network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("Disk I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("SHA-256 checksum mismatch (expected: {expected}, got: {actual})")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("Unsafe path access attempt (path traversal): {0}")]
    PathTraversal(String),
    #[error("No supported provider for the given URL: {0}")]
    UnsupportedUrl(String),
    #[error("Download was cancelled by the user")]
    Cancelled,
    #[error("Download task error: {0}")]
    General(String),
}

/// Download job state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum DownloadJobState {
    Pending,
    Downloading,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl DownloadJobState {
    fn is_finished(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Cancelled)
    }
}

/// Metadata of a queued download job.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DownloadJob {
    pub id: String,
    pub provider: String,
    pub remote_url: String,
    pub destination_path: String,
    pub state: DownloadJobState,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub expected_sha256: Option<String>,
    pub actual_sha256: Option<String>,
    pub error: Option<String>,
    pub created_at: u64,
    pub completed_at: Option<u64>,
}

/// Contract for audio download providers.
#[async_trait::async_trait]
pub trait DownloadProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn supports_url(&self, url: &str) -> bool;
    async fn download(
        &self,
        url: &str,
        destination_path: &Path,
        expected_sha256: Option<&str>,
        cancel_flag: Arc<AtomicBool>,
        progress_callback: Option<Box<dyn Fn(u64, Option<u64>) + Send + Sync>>,
    ) -> Result<PathBuf, DownloadError>;
}

/// Direct download provider over HTTP/HTTPS.
pub struct HttpDownloadProvider {
    client: metadata::http::LazyClient,
}

impl Default for HttpDownloadProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpDownloadProvider {
    pub fn new() -> Self {
        Self {
            client: metadata::http::LazyClient::with_builder(
                build_client,
                std::time::Duration::from_secs(3600),
            ),
        }
    }
}

fn build_client(timeout: std::time::Duration) -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .user_agent(format!(
            "Auralune/{} ( legal-download-client )",
            env!("CARGO_PKG_VERSION")
        ))
        .connect_timeout(std::time::Duration::from_secs(30))
        .timeout(timeout)
        // A download URL comes from the UI or a catalog: it may not bounce to a local address.
        .redirect(metadata::http::redirect_policy())
        .build()
}

#[async_trait::async_trait]
impl DownloadProvider for HttpDownloadProvider {
    fn name(&self) -> &'static str {
        "DirectHttp"
    }

    fn supports_url(&self, url: &str) -> bool {
        url.starts_with("http://") || url.starts_with("https://")
    }

    async fn download(
        &self,
        url: &str,
        destination_path: &Path,
        expected_sha256: Option<&str>,
        cancel_flag: Arc<AtomicBool>,
        progress_callback: Option<Box<dyn Fn(u64, Option<u64>) + Send + Sync>>,
    ) -> Result<PathBuf, DownloadError> {
        // 1. Validate the destination path against path traversal
        let target = destination_path.to_path_buf();
        tokio::task::spawn_blocking(move || validate_safe_destination_path(&target))
            .await
            .map_err(|e| DownloadError::General(e.to_string()))??;

        // Make sure the destination directory exists
        if let Some(parent) = destination_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        // 2. Prepare the temp file next to the target file
        let file_stem = destination_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("download");
        // Counter in the name: parallel downloads to the same name do not share a temp file.
        let temp_filename = format!(
            ".auralune_tmp_{}_{}_{}",
            std::process::id(),
            next_sequence(),
            file_stem
        );
        let temp_path = destination_path
            .parent()
            .map(|p| p.join(&temp_filename))
            .unwrap_or_else(|| PathBuf::from(&temp_filename));

        info!("Starting download {} -> temp file: {:?}", url, temp_path);

        // 3. Start the streaming download
        let res = self.client.client()?.get(url).send().await?;
        if !res.status().is_success() {
            return Err(DownloadError::General(format!(
                "Server returned HTTP error: {}",
                res.status()
            )));
        }

        let total_bytes = res.content_length();
        let raw_file = tokio::fs::File::create(&temp_path).await?;
        let mut file = tokio::io::BufWriter::with_capacity(256 * 1024, raw_file);
        // Removes the temp file on every early exit (network/disk error, cancellation,
        // checksum mismatch). Disarmed only after the atomic move.
        let mut temp_guard = TempFileGuard::new(temp_path.clone());
        let mut hasher = Sha256::new();
        let mut downloaded_bytes: u64 = 0;

        let mut stream = res;
        let mut last_data = std::time::Instant::now();
        let mut last_report: Option<std::time::Instant> = None;
        let mut reported_bytes: Option<u64> = None;
        loop {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err(DownloadError::Cancelled);
            }
            // Short per-chunk timeout: cancellation works even on a stalled connection.
            let chunk = match tokio::time::timeout(CANCEL_POLL_INTERVAL, stream.chunk()).await {
                Err(_) => {
                    if last_data.elapsed() > STALL_TIMEOUT {
                        return Err(DownloadError::General(format!(
                            "No data for {} s, download aborted",
                            STALL_TIMEOUT.as_secs()
                        )));
                    }
                    continue;
                }
                Ok(chunk) => match chunk? {
                    Some(chunk) => chunk,
                    None => break,
                },
            };
            last_data = std::time::Instant::now();

            file.write_all(&chunk).await?;
            hasher.update(&chunk);
            downloaded_bytes += chunk.len() as u64;

            if let Some(ref cb) = progress_callback {
                if last_report.is_none_or(|at| at.elapsed() >= PROGRESS_INTERVAL) {
                    cb(downloaded_bytes, total_bytes);
                    last_report = Some(std::time::Instant::now());
                    reported_bytes = Some(downloaded_bytes);
                }
            }
        }
        if let Some(ref cb) = progress_callback {
            if downloaded_bytes > 0 && reported_bytes != Some(downloaded_bytes) {
                cb(downloaded_bytes, total_bytes);
            }
        }

        file.flush().await?;
        file.get_ref().sync_all().await?;
        drop(file);

        // 4. Verify the SHA-256 checksum
        let calculated_sha256 = hex::encode(hasher.finalize());
        if let Some(expected) = expected_sha256 {
            let clean_expected = expected.trim().to_lowercase();
            if clean_expected != calculated_sha256.to_lowercase() {
                return Err(DownloadError::ChecksumMismatch {
                    expected: clean_expected,
                    actual: calculated_sha256,
                });
            }
            info!(
                "SHA-256 checksum verified successfully ({})",
                calculated_sha256
            );
        }

        // 5. Atomically move the temp file to the destination path
        tokio::fs::rename(&temp_path, destination_path).await?;
        temp_guard.disarm();
        info!(
            "Download finished! Saved atomically to: {:?}",
            destination_path
        );

        Ok(destination_path.to_path_buf())
    }
}

/// All jobs that have not finished, and the latest [`MAX_FINISHED_JOBS`] that have.
#[derive(Default)]
struct JobList {
    /// By ID, with the number the job was added under.
    jobs: HashMap<String, (u64, DownloadJob)>,
    next: u64,
}

impl JobList {
    fn add(&mut self, job: DownloadJob) {
        self.jobs.insert(job.id.clone(), (self.next, job));
        self.next += 1;
    }

    fn update(&mut self, id: &str, change: impl FnOnce(&mut DownloadJob)) {
        if let Some((_, job)) = self.jobs.get_mut(id) {
            change(job);
        }
    }

    /// Records how a job ended and forgets the oldest finished ones above the limit.
    fn finish(&mut self, id: &str, change: impl FnOnce(&mut DownloadJob)) {
        self.update(id, change);
        let mut finished: Vec<(u64, String)> = self
            .jobs
            .values()
            .filter(|(_, job)| job.state.is_finished())
            .map(|(number, job)| (*number, job.id.clone()))
            .collect();
        if finished.len() <= MAX_FINISHED_JOBS {
            return;
        }
        finished.sort_unstable();
        for (_, id) in &finished[..finished.len() - MAX_FINISHED_JOBS] {
            self.jobs.remove(id);
        }
    }

    /// Every job, in the order they were added.
    fn list(&self) -> Vec<DownloadJob> {
        let mut jobs: Vec<&(u64, DownloadJob)> = self.jobs.values().collect();
        jobs.sort_unstable_by_key(|(number, _)| *number);
        jobs.into_iter().map(|(_, job)| job.clone()).collect()
    }
}

/// Audio download queue manager.
#[derive(Clone)]
pub struct DownloadManager {
    provider: Arc<HttpDownloadProvider>,
    jobs: Arc<Mutex<JobList>>,
    active_cancel_flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            provider: Arc::new(HttpDownloadProvider::new()),
            jobs: Arc::default(),
            active_cancel_flags: Arc::default(),
        }
    }

    /// Adds a new download job to the queue and starts it asynchronously.
    pub async fn add_download_job(
        &self,
        remote_url: String,
        destination_path: String,
        expected_sha256: Option<String>,
    ) -> Result<String, DownloadError> {
        let job_id = format!(
            "dl_{}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
            next_sequence()
        );

        let now_ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        let job = DownloadJob {
            id: job_id.clone(),
            provider: self.provider.name().to_string(),
            remote_url: remote_url.clone(),
            destination_path: destination_path.clone(),
            state: DownloadJobState::Pending,
            downloaded_bytes: 0,
            total_bytes: None,
            expected_sha256: expected_sha256.clone(),
            actual_sha256: None,
            error: None,
            created_at: now_ts,
            completed_at: None,
        };

        {
            let mut list = self
                .jobs
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            list.add(job);
        }

        let cancel_flag = Arc::new(AtomicBool::new(false));
        {
            let mut flags = self
                .active_cancel_flags
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            flags.insert(job_id.clone(), cancel_flag.clone());
        }

        let provider = self.provider.clone();
        let jobs_ref = self.jobs.clone();
        let flags_ref = self.active_cancel_flags.clone();
        let target_job_id = job_id.clone();

        tokio::spawn(async move {
            {
                let mut list = jobs_ref
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                list.update(&target_job_id, |j| j.state = DownloadJobState::Downloading);
            }

            let dest_path = PathBuf::from(&destination_path);
            let jobs_progress = jobs_ref.clone();
            let progress_id = target_job_id.clone();

            let progress_cb = Box::new(move |downloaded: u64, total: Option<u64>| {
                let mut list = jobs_progress
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                list.update(&progress_id, |j| {
                    j.downloaded_bytes = downloaded;
                    j.total_bytes = total;
                });
            });

            let res = provider
                .download(
                    &remote_url,
                    &dest_path,
                    expected_sha256.as_deref(),
                    cancel_flag,
                    Some(progress_cb),
                )
                .await;

            let mut list = jobs_ref
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            list.finish(&target_job_id, |j| match res {
                Ok(_) => {
                    j.state = DownloadJobState::Completed;
                    j.completed_at = Some(
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs(),
                    );
                }
                Err(DownloadError::Cancelled) => {
                    j.state = DownloadJobState::Cancelled;
                }
                Err(e) => {
                    j.state = DownloadJobState::Failed;
                    j.error = Some(e.to_string());
                }
            });
            drop(list);

            let mut flags = flags_ref
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            flags.remove(&target_job_id);
        });

        Ok(job_id)
    }

    /// Cancels an active download job.
    pub fn cancel_download(&self, job_id: &str) -> bool {
        let flags = self
            .active_cancel_flags
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(flag) = flags.get(job_id) {
            flag.store(true, Ordering::Relaxed);
            true
        } else {
            false
        }
    }

    /// Returns the active download jobs and the latest finished ones, oldest first.
    pub fn list_jobs(&self) -> Vec<DownloadJob> {
        self.jobs
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .list()
    }
}

/// Checks a download target against the shared `domain::paths::check_write_target` rules:
/// an absolute path, no `..`, outside system directories and hidden `$HOME` entries
/// (except the app's data/cache directories, where AI models go).
pub fn validate_safe_destination_path(path: &Path) -> Result<(), DownloadError> {
    let homes: Vec<PathBuf> = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .into_iter()
        .flat_map(with_resolved)
        .collect();
    #[cfg(windows)]
    let app_roots: Vec<PathBuf> = ["LOCALAPPDATA", "APPDATA"]
        .iter()
        .filter_map(|var| std::env::var_os(var).map(PathBuf::from))
        .flat_map(with_resolved)
        .flat_map(|base| [base.join("auralune"), base.join("com.auralune.player")])
        .collect();
    #[cfg(not(windows))]
    let app_roots: Vec<PathBuf> = [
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
    .collect();
    let homes: Vec<&Path> = homes.iter().map(PathBuf::as_path).collect();
    let roots: Vec<&Path> = app_roots.iter().map(|p| p.as_path()).collect();
    domain::paths::check_write_target(path, &homes, &roots)
        .map_err(|e| DownloadError::PathTraversal(e.to_string()))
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
struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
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

/// Minimum time between two progress reports of one download.
const PROGRESS_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);
/// How many finished jobs stay in the list.
const MAX_FINISHED_JOBS: usize = 200;
/// How often the cancellation flag is checked while the server sends no data.
const CANCEL_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);
/// After this long without any data the download is aborted.
const STALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

/// Monotonic process counter: unique job IDs and temp file names.
fn next_sequence() -> u64 {
    static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    SEQUENCE.fetch_add(1, Ordering::Relaxed)
}
