import { useMemo, useSyncExternalStore } from 'react';
import { enqueueYouTubeDownload } from '../api/downloads';
import { downloadJobsStore } from '../state/volatileStores';
import type { YtDlpJobDto } from '../types/downloads';
import {
  activeDownloadCount,
  collectionDownloadState,
  trackDownloadState,
  type SearchDownloadState,
} from '../views/search/searchDownloadModel';
import { upsertDownloadJob } from './useDownloadsManager';

/**
 * Queues a YouTube download and shows its job in the queue at once, before the first progress
 * event arrives. Rejects with the `IpcError` when it could not be queued.
 */
export async function startYouTubeDownload(
  kind: 'track' | 'album' | 'playlist',
  externalId: string,
  title: string,
): Promise<YtDlpJobDto> {
  const job = await enqueueYouTubeDownload(kind, externalId, title);
  downloadJobsStore.set((jobs) => upsertDownloadJob(jobs, job));
  return job;
}

/**
 * Reads one result's state out of the job list. The jobs tick with every progress event, so the
 * state is compared as text: a row re-renders only when its own state changes.
 */
function useDownloadSelector(select: (jobs: readonly YtDlpJobDto[]) => SearchDownloadState): SearchDownloadState {
  const encoded = useSyncExternalStore(downloadJobsStore.subscribe, () => JSON.stringify(select(downloadJobsStore.get())));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the text was written on the line above
  return useMemo(() => JSON.parse(encoded) as SearchDownloadState, [encoded]);
}

/** Download state of a YouTube track shown in Search. */
export function useTrackDownloadState(videoId: string): SearchDownloadState {
  return useDownloadSelector((jobs) => trackDownloadState(jobs, videoId));
}

/** Download state of a YouTube album or playlist shown in Search. */
export function useCollectionDownloadState(collectionId: string): SearchDownloadState {
  return useDownloadSelector((jobs) => collectionDownloadState(jobs, collectionId));
}

/** How many downloads are waiting or running. */
export function useActiveDownloadCount(): number {
  return useSyncExternalStore(downloadJobsStore.subscribe, () => activeDownloadCount(downloadJobsStore.get()));
}
