//! Keeps track of running and finished downloads.

use crate::{DownloadError, HttpDownloadProvider};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How many finished jobs stay in the list.
const MAX_FINISHED_JOBS: usize = 200;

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

struct Entry {
    job: DownloadJob,
    cancel: Arc<AtomicBool>,
}

/// All jobs that have not finished, and the latest [`MAX_FINISHED_JOBS`] that have, oldest first.
#[derive(Clone, Default)]
struct JobList(Arc<Mutex<Vec<Entry>>>);

impl JobList {
    fn lock(&self) -> MutexGuard<'_, Vec<Entry>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn update(&self, id: &str, change: impl FnOnce(&mut DownloadJob)) {
        if let Some(entry) = self.lock().iter_mut().find(|entry| entry.job.id == id) {
            change(&mut entry.job);
        }
    }

    /// Forgets the oldest finished jobs above the limit.
    fn forget_oldest_finished(&self) {
        let mut entries = self.lock();
        let is_finished = |entry: &Entry| entry.job.state.is_finished();
        let finished = entries.iter().filter(|entry| is_finished(entry)).count();
        let mut excess = finished.saturating_sub(MAX_FINISHED_JOBS);
        entries.retain(|entry| {
            let is_dropped = excess > 0 && is_finished(entry);
            excess -= usize::from(is_dropped);
            !is_dropped
        });
    }
}

/// Audio download queue manager.
#[derive(Clone)]
pub struct DownloadManager {
    provider: Arc<HttpDownloadProvider>,
    jobs: JobList,
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            provider: Arc::new(HttpDownloadProvider::for_untrusted_urls()),
            jobs: JobList::default(),
        }
    }

    /// Adds a new download job to the list, starts it in the background and returns its ID.
    pub fn add_download_job(
        &self,
        remote_url: String,
        destination_path: String,
        expected_sha256: Option<String>,
    ) -> String {
        static SEQUENCE: AtomicU64 = AtomicU64::new(0);
        let now = since_epoch();
        let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let id = format!("dl_{}_{sequence}", now.as_millis());
        let cancel = Arc::new(AtomicBool::new(false));
        self.jobs.lock().push(Entry {
            job: DownloadJob {
                id: id.clone(),
                provider: "DirectHttp".to_string(),
                remote_url: remote_url.clone(),
                destination_path: destination_path.clone(),
                state: DownloadJobState::Pending,
                downloaded_bytes: 0,
                total_bytes: None,
                expected_sha256: expected_sha256.clone(),
                actual_sha256: None,
                error: None,
                created_at: now.as_secs(),
                completed_at: None,
            },
            cancel: cancel.clone(),
        });

        let (provider, jobs, job_id) = (self.provider.clone(), self.jobs.clone(), id.clone());
        tokio::spawn(async move {
            jobs.update(&job_id, |job| job.state = DownloadJobState::Downloading);
            let (progress_jobs, progress_id) = (jobs.clone(), job_id.clone());
            let result = provider
                .download(
                    &remote_url,
                    Path::new(&destination_path),
                    expected_sha256.as_deref(),
                    cancel,
                    Some(Box::new(move |downloaded, total| {
                        progress_jobs.update(&progress_id, |job| {
                            job.downloaded_bytes = downloaded;
                            job.total_bytes = total;
                        });
                    })),
                )
                .await;
            jobs.update(&job_id, |job| match result {
                Ok(file) => {
                    job.state = DownloadJobState::Completed;
                    job.actual_sha256 = Some(file.sha256);
                    job.completed_at = Some(since_epoch().as_secs());
                }
                Err(DownloadError::Cancelled) => job.state = DownloadJobState::Cancelled,
                Err(e) => {
                    job.state = DownloadJobState::Failed;
                    // The HTTP stack quotes the whole URL, query included.
                    job.error = Some(domain::redact::redact_urls(&e.to_string()));
                }
            });
            jobs.forget_oldest_finished();
        });
        id
    }

    /// Cancels an active download job. `false` when it has ended already.
    pub fn cancel_download(&self, job_id: &str) -> bool {
        let entries = self.jobs.lock();
        let active = entries
            .iter()
            .find(|entry| entry.job.id == job_id && !entry.job.state.is_finished());
        if let Some(entry) = active {
            entry.cancel.store(true, Ordering::Relaxed);
        }
        active.is_some()
    }

    /// Returns the active download jobs and the latest finished ones, oldest first.
    pub fn list_jobs(&self) -> Vec<DownloadJob> {
        let entries = self.jobs.lock();
        entries.iter().map(|entry| entry.job.clone()).collect()
    }
}

fn since_epoch() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}
