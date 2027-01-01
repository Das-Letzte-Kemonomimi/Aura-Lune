//! Downloads one file over HTTP.

use crate::{DownloadError, validate_safe_destination_path};
use metadata::fs_util::StagedFile;
use metadata::http::{ClientBuilderFn, LazyClient, redirect_policy};
use metadata::net_guard::PublicOnlyResolver;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tracing::info;

/// Minimum time between two progress reports of one download.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// How often the cancellation flag is checked while the server sends no data.
const CANCEL_POLL_INTERVAL: Duration = Duration::from_millis(500);

/// After this long without any data the download is aborted.
const STALL_TIMEOUT: Duration = Duration::from_secs(120);

/// Gets the bytes written so far and, if the server says, how many there are in all.
pub type ProgressCallback = Box<dyn Fn(u64, Option<u64>) + Send + Sync>;

/// A finished download.
#[derive(Debug, Clone)]
pub struct DownloadedFile {
    pub path: PathBuf,
    /// SHA-256 of what was written, in lowercase hex.
    pub sha256: String,
}

/// Downloads files over HTTP/HTTPS.
pub struct HttpDownloadProvider {
    client: LazyClient,
}

impl Default for HttpDownloadProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpDownloadProvider {
    /// For URLs of fixed hosts: AI models, tools and app updates.
    pub fn new() -> Self {
        Self::with_builder(|timeout| client_builder(timeout).build())
    }

    /// For URLs chosen by the UI: also refuses names that resolve to a local address. The caller
    /// checks the URL itself, because an IP address in it is not resolved.
    pub fn for_untrusted_urls() -> Self {
        Self::with_builder(|timeout| {
            client_builder(timeout)
                .dns_resolver(PublicOnlyResolver::from_env())
                .build()
        })
    }

    fn with_builder(build: ClientBuilderFn) -> Self {
        Self {
            client: LazyClient::with_builder(build, Duration::from_secs(3600)),
        }
    }

    /// Saves `url` as `destination_path`, which is replaced only once the whole file is there and
    /// its checksum matches.
    pub async fn download(
        &self,
        url: &str,
        destination_path: &Path,
        expected_sha256: Option<&str>,
        cancel_flag: Arc<AtomicBool>,
        on_progress: Option<ProgressCallback>,
    ) -> Result<DownloadedFile, DownloadError> {
        // From here on only the checked path is used, with its links resolved.
        let target = destination_path.to_path_buf();
        let path = tokio::task::spawn_blocking(move || validate_safe_destination_path(&target))
            .await
            .map_err(|e| DownloadError::General(e.to_string()))??;
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        info!(
            "Starting download {} -> {}",
            domain::redact::redact_urls(url),
            path.display()
        );

        let request = self.client.client()?.get(url).send();
        let response = wait_for_server(request, &cancel_flag).await??;
        if !response.status().is_success() {
            return Err(DownloadError::General(format!(
                "Server returned HTTP error: {}",
                response.status()
            )));
        }

        // Removed on every early exit (network/disk error, cancellation, checksum mismatch).
        let staged = StagedFile::beside(&path);
        let sha256 = save_body(response, staged.path(), &cancel_flag, on_progress).await?;
        if let Some(expected) = expected_sha256.map(|expected| expected.trim().to_lowercase())
            && expected != sha256
        {
            return Err(DownloadError::ChecksumMismatch {
                expected,
                actual: sha256,
            });
        }
        staged.persist(&path)?;
        info!("Download finished (SHA-256 {sha256}): {}", path.display());
        Ok(DownloadedFile { path, sha256 })
    }
}

fn client_builder(timeout: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(concat!(
            "Auralune/",
            env!("CARGO_PKG_VERSION"),
            " ( legal-download-client )"
        ))
        .connect_timeout(Duration::from_secs(30))
        .timeout(timeout)
        // A download URL comes from the UI or a catalog: it may not bounce to a local address.
        .redirect(redirect_policy())
}

/// Writes the answer to a new file at `path`. Returns the SHA-256 of what was written, in
/// lowercase hex.
async fn save_body(
    mut response: reqwest::Response,
    path: &Path,
    cancel_flag: &AtomicBool,
    on_progress: Option<ProgressCallback>,
) -> Result<String, DownloadError> {
    let total_bytes = response.content_length();
    let raw_file = tokio::fs::File::create(path).await?;
    let mut file = tokio::io::BufWriter::with_capacity(256 * 1024, raw_file);
    let mut hasher = Sha256::new();
    let mut downloaded_bytes: u64 = 0;
    let mut last_report: Option<(Instant, u64)> = None;
    while let Some(chunk) = wait_for_server(response.chunk(), cancel_flag).await?? {
        file.write_all(&chunk).await?;
        hasher.update(&chunk);
        downloaded_bytes += chunk.len() as u64;

        if let Some(report) = &on_progress
            && last_report.is_none_or(|(at, _)| at.elapsed() >= PROGRESS_INTERVAL)
        {
            report(downloaded_bytes, total_bytes);
            last_report = Some((Instant::now(), downloaded_bytes));
        }
    }
    if let Some(report) = &on_progress
        && last_report.is_some_and(|(_, reported)| reported != downloaded_bytes)
    {
        report(downloaded_bytes, total_bytes);
    }
    file.flush().await?;
    file.get_ref().sync_all().await?;
    Ok(hex::encode(hasher.finalize()))
}

/// Waits for the server's next answer. Ends early when the download is cancelled, also on a
/// connection that stays silent, and gives up after [`STALL_TIMEOUT`].
async fn wait_for_server<T>(
    answer: impl Future<Output = T>,
    cancel_flag: &AtomicBool,
) -> Result<T, DownloadError> {
    let started = Instant::now();
    tokio::pin!(answer);
    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err(DownloadError::Cancelled);
        }
        if let Ok(answer) = tokio::time::timeout(CANCEL_POLL_INTERVAL, &mut answer).await {
            return Ok(answer);
        }
        if started.elapsed() > STALL_TIMEOUT {
            return Err(DownloadError::General(format!(
                "No data for {} s, download aborted",
                STALL_TIMEOUT.as_secs()
            )));
        }
    }
}
