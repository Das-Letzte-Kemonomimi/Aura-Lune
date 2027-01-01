import { useRef } from 'react';
import { logFailure } from '../api/ipc';
import { getSetting } from '../api/settings';
import { downloadJobsStore } from '../state/volatileStores';
import type { YtDlpItemDoneEvent } from '../types/downloads';
import { deliveredByEarlierTry } from '../utils/downloadJobs';
import type { DownloadsManager } from './useDownloadsManager';
import { useTauriEvent } from './useTauriEvent';

export const YTDLP_ITEM_DONE_EVENT = 'auralune://ytdlp-download-item-done';

/**
 * Plays or queues finished downloads the way the listener chose. Every window receives the event,
 * so only the main window may use this hook: with two of them each song would be queued twice.
 */
export function useFinishedDownloads(
  { playItem, queueItem }: Pick<DownloadsManager, 'playItem' | 'queueItem'>,
  onLibraryUpdated: () => Promise<void>,
): void {
  const startedJobsRef = useRef(new Set<string>());
  /** One song is handed over after another, so that they are queued in the order they finished. */
  const handoverRef = useRef(Promise.resolve());

  const handOver = async ({ job_id: jobId, item }: YtDlpItemDoneEvent) => {
    // The switches may have been changed in the pop-out Downloads window, so they are read now.
    const playsFirst = await getSetting('ytdlp_auto_play_first');
    if (playsFirst === 'true' && !startedJobsRef.current.has(jobId)) {
      startedJobsRef.current.add(jobId);
      playItem(item);
      return;
    }
    if ((await getSetting('ytdlp_auto_queue')) === 'true') await queueItem(item);
  };

  useTauriEvent<YtDlpItemDoneEvent>(YTDLP_ITEM_DONE_EVENT, (done) => {
    void onLibraryUpdated();
    // Downloading an unfinished list anew reports its first songs again; they were played or queued then.
    const path = done.item.file_path;
    if (path && deliveredByEarlierTry(downloadJobsStore.get(), done.job_id, path)) return;
    handoverRef.current = handoverRef.current
      .then(() => handOver(done))
      .catch(logFailure('Failed to play or queue a finished download'));
  });
}
