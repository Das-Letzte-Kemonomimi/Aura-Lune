//! Downloads one file over HTTP.

use super::*;

/// A finished download.
#[derive(Debug, Clone)]
pub struct DownloadedFile {
    pub path: PathBuf,
    /// SHA-256 of what was written, in lowercase hex.
    pub sha256: String,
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
    ) -> Result<DownloadedFile, DownloadError>;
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
    /// For URLs of fixed hosts: AI models, tools and app updates.
    pub fn new() -> Self {
        Self::with_builder(build_client)
    }

    /// For URLs chosen by the UI: also refuses names that resolve to a local address. The caller
    /// checks the URL itself, because an IP address in it is not resolved.
    pub fn for_untrusted_urls() -> Self {
        Self::with_builder(build_public_client)
    }

    fn with_builder(build: metadata::http::ClientBuilderFn) -> Self {
        let timeout = std::time::Duration::from_secs(3600);
        Self {
            client: metadata::http::LazyClient::with_builder(build, timeout),
        }
    }
}

fn build_client(timeout: std::time::Duration) -> Result<reqwest::Client, reqwest::Error> {
    client_builder(timeout).build()
}

fn build_public_client(timeout: std::time::Duration) -> Result<reqwest::Client, reqwest::Error> {
    client_builder(timeout)
        .dns_resolver(metadata::net_guard::PublicOnlyResolver::from_env())
        .build()
}

fn client_builder(timeout: std::time::Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(format!(
            "Auralune/{} ( legal-download-client )",
            env!("CARGO_PKG_VERSION")
        ))
        .connect_timeout(std::time::Duration::from_secs(30))
        .timeout(timeout)
        // A download URL comes from the UI or a catalog: it may not bounce to a local address.
        .redirect(metadata::http::redirect_policy())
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
    ) -> Result<DownloadedFile, DownloadError> {
        // 1. Validate the destination path against path traversal. From here on only the checked
        // path is used, with its links resolved.
        let target = destination_path.to_path_buf();
        let destination_path =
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

        info!(
            "Starting download {} -> temp file: {:?}",
            domain::redact::redact_urls(url),
            temp_path
        );

        // 3. Start the streaming download
        let request = self.client.client()?.get(url).send();
        let res = wait_for_server(request, &cancel_flag).await??;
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
        let mut last_report: Option<std::time::Instant> = None;
        let mut reported_bytes: Option<u64> = None;
        while let Some(chunk) = wait_for_server(stream.chunk(), &cancel_flag).await?? {
            file.write_all(&chunk).await?;
            hasher.update(&chunk);
            downloaded_bytes += chunk.len() as u64;

            if let Some(ref cb) = progress_callback
                && last_report.is_none_or(|at| at.elapsed() >= PROGRESS_INTERVAL)
            {
                cb(downloaded_bytes, total_bytes);
                last_report = Some(std::time::Instant::now());
                reported_bytes = Some(downloaded_bytes);
            }
        }
        if let Some(ref cb) = progress_callback
            && downloaded_bytes > 0
            && reported_bytes != Some(downloaded_bytes)
        {
            cb(downloaded_bytes, total_bytes);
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
        tokio::fs::rename(&temp_path, &destination_path).await?;
        temp_guard.disarm();
        info!(
            "Download finished! Saved atomically to: {:?}",
            destination_path
        );

        Ok(DownloadedFile {
            path: destination_path,
            sha256: calculated_sha256,
        })
    }
}

/// Waits for the server's next answer. Ends early when the download is cancelled, also on a
/// connection that stays silent, and gives up after [`STALL_TIMEOUT`].
async fn wait_for_server<T>(
    answer: impl Future<Output = T>,
    cancel_flag: &AtomicBool,
) -> Result<T, DownloadError> {
    let started = std::time::Instant::now();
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

/// Minimum time between two progress reports of one download.
const PROGRESS_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);

/// How often the cancellation flag is checked while the server sends no data.
const CANCEL_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);

/// After this long without any data the download is aborted.
const STALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
