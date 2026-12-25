import type { YtDlpJobDto } from '../types/downloads';

/** Whether an album or playlist download ended with some of its songs missing. */
export function hasMissingSongs(job: YtDlpJobDto): boolean {
  return job.is_playlist && job.state === 'Completed' && job.completed_items < job.total_items;
}
