import type { YtDlpJobDto } from '../../types/downloads';
import { hasMissingSongs } from '../../utils/downloadJobs';

/** What the download queue knows about one search result. */
export type SearchDownloadState =
  | { status: 'idle' }
  | { status: 'queued' }
  /** `completed` and `total` count the tracks of an album or playlist. */
  | { status: 'downloading'; percent: number; completed?: number; total?: number }
  | { status: 'done' }
  | { status: 'failed'; error: string | null };

const IDLE: SearchDownloadState = { status: 'idle' };

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** The YouTube video id a single-track job downloads. */
function videoIdOf(job: YtDlpJobDto): string | null {
  return job.is_playlist ? null : (parseUrl(job.url)?.searchParams.get('v') ?? null);
}

/** A playlist or album id as the download URL carries it: without the `VL` browse prefix. */
function listKey(collectionId: string): string {
  return collectionId.startsWith('VL') ? collectionId.slice(2) : collectionId;
}

/** The playlist or album id a list job downloads. */
function listIdOf(job: YtDlpJobDto): string | null {
  if (!job.is_playlist) return null;
  const url = parseUrl(job.url);
  if (!url) return null;
  const browse = url.pathname.match(/^\/browse\/([^/]+)/);
  return url.searchParams.get('list') ?? browse?.[1] ?? null;
}

/** A job's own state, or `null` for a cancelled one: its result may be downloaded again. */
function jobState(job: YtDlpJobDto): SearchDownloadState | null {
  switch (job.state) {
    case 'Pending':
      return { status: 'queued' };
    case 'Downloading':
    case 'Paused':
      return { status: 'downloading', percent: Math.round(job.percent) };
    case 'Completed':
      return hasMissingSongs(job) ? { status: 'failed', error: job.error } : { status: 'done' };
    case 'Failed':
      return { status: 'failed', error: job.error };
    case 'Cancelled':
      return null;
  }
}

/** State of one track inside a list job, or `null` when the job says nothing about it. */
function itemState(job: YtDlpJobDto, videoId: string): SearchDownloadState | null {
  const item = job.items.find((i) => i.external_id === videoId);
  if (!item) return null;
  if (item.state === 'Completed') return { status: 'done' };
  if (item.state === 'Failed') return { status: 'failed', error: item.error };
  // An item left unfinished by a job that has ended will not move again.
  if (job.state !== 'Pending' && job.state !== 'Downloading' && job.state !== 'Paused') return null;
  return { status: 'downloading', percent: Math.round(item.percent) };
}

/** Download state of a YouTube track: from its own job, or from an album or playlist job holding it. */
export function trackDownloadState(jobs: readonly YtDlpJobDto[], videoId: string): SearchDownloadState {
  // The newest job wins: a retry replaces the failure before it.
  for (let i = jobs.length - 1; i >= 0; i--) {
    const job = jobs[i];
    const state = videoIdOf(job) === videoId ? jobState(job) : itemState(job, videoId);
    if (state) return state;
  }
  return IDLE;
}

/** Download state of a YouTube album or playlist, with how many of its tracks are done. */
export function collectionDownloadState(jobs: readonly YtDlpJobDto[], collectionId: string): SearchDownloadState {
  const key = listKey(collectionId);
  for (let i = jobs.length - 1; i >= 0; i--) {
    const job = jobs[i];
    if (listIdOf(job) !== key) continue;
    const state = jobState(job);
    if (!state) continue;
    // A retry from Search downloads the whole list, so one of chosen or limited songs is left to the Downloads page.
    if (state.status === 'failed' && (job.selected_indices.length > 0 || job.max_items)) continue;
    return state.status === 'downloading'
      ? { ...state, completed: job.completed_items, total: job.total_items }
      : state;
  }
  return IDLE;
}

/** Jobs that are waiting or running. */
export function activeDownloadCount(jobs: readonly YtDlpJobDto[]): number {
  return jobs.filter((job) => job.state === 'Pending' || job.state === 'Downloading' || job.state === 'Paused').length;
}
