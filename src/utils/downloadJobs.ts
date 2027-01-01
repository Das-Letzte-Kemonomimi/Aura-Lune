import type { YtDlpJobDto } from '../types/downloads';

/**
 * Whether an earlier download of the same address already delivered this file and then ended with
 * something missing, so it arrives a second time only because the address was entered again.
 */
export function deliveredByEarlierTry(jobs: readonly YtDlpJobDto[], jobId: string, filePath: string): boolean {
  const current = jobs.findIndex((job) => job.id === jobId);
  if (current < 0) return false;
  return jobs
    .slice(0, current)
    .some(
      (job) =>
        job.url === jobs[current].url &&
        (job.state === 'Failed' || job.state === 'Cancelled' || hasMissingSongs(job)) &&
        job.items.some((item) => item.state === 'Completed' && item.file_path === filePath),
    );
}

/** Whether an album or playlist download ended with some of its songs missing. */
export function hasMissingSongs(job: YtDlpJobDto): boolean {
  return job.is_playlist && job.state === 'Completed' && job.completed_items < job.total_items;
}
