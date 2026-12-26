//! Keeps track of running and finished downloads.

use super::*;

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

    pub(super) fn update(&mut self, id: &str, change: impl FnOnce(&mut DownloadJob)) {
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
            provider: Arc::new(HttpDownloadProvider::for_untrusted_urls()),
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

            // Before the job is listed as finished, so a finished one can never be cancelled.
            flags_ref
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&target_job_id);

            let mut list = jobs_ref
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            list.finish(&target_job_id, |j| match res {
                Ok(file) => {
                    j.actual_sha256 = Some(file.sha256);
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
                    // The HTTP stack quotes the whole URL, query included.
                    j.error = Some(domain::redact::redact_urls(&e.to_string()));
                }
            });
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

/// How many finished jobs stay in the list.
const MAX_FINISHED_JOBS: usize = 200;
