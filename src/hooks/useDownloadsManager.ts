import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../api/ipc';
import { restoreSetting, saveSetting, type SettingKey } from '../api/settings';
import { getToolsStatus } from '../api/tools';
import { toolsStatusStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';
import { downloadJobsStore } from '../state/volatileStores';
import type {
  YtDlpEnqueueRequest,
  YtDlpJobDto,
  YtDlpJobItemDto,
  YtDlpProbeResultDto,
  YtDlpProgressEvent,
} from '../types/downloads';
import type { TrackRecord } from '../types/library';
import { useShallowMemo } from './useShallowMemo';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';
import { useToolsUpdated } from './useToolsUpdated';

/** How many downloads may run together; the backend allows no more. */
export const MAX_CONCURRENCY_CHOICES = [1, 2, 3] as const;
export type MaxConcurrency = (typeof MAX_CONCURRENCY_CHOICES)[number];

export const YTDLP_PROGRESS_EVENT = 'auralune://ytdlp-download-progress';

/** How a window plays and queues a downloaded song: as a library track, or by path until it is one. */
export interface DownloadPlaybackActions {
  onPlayTrack: (track: TrackRecord) => void;
  onPlayPath: (path: string) => void;
  onAddToQueue: (track: TrackRecord) => Promise<void> | void;
  onAddTrackNext: (track: TrackRecord) => void;
  onAddUriToQueue: (path: string) => Promise<void> | void;
}

export interface UseDownloadsManagerOptions extends DownloadPlaybackActions {
  /** Whether the downloads are on screen. The job list and tool status load the first time. */
  visible?: boolean;
}

/** Inserts or updates a download job by ID while preserving FIFO order. */
export function upsertDownloadJob(jobs: YtDlpJobDto[], incoming: YtDlpJobDto): YtDlpJobDto[] {
  return jobs.some((job) => job.id === incoming.id)
    ? jobs.map((job) => (job.id === incoming.id ? incoming : job))
    : [...jobs, incoming];
}

function showJob(job: YtDlpJobDto): void {
  downloadJobsStore.set((jobs) => upsertDownloadJob(jobs, job));
}

/** yt-dlp's names of formats that a download request names differently. */
const REQUEST_FORMATS = new Map([
  ['best', 'original'],
  ['vorbis', 'ogg'],
]);

/** A download preference, kept as text. A change applies at once, even when it cannot be saved. */
function useDownloadSetting(key: SettingKey, fallback: string) {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    void restoreSetting(key, (saved) => {
      if (saved) setValue(saved);
    });
  }, [key]);
  const change = useCallback(
    (next: string) => {
      setValue(next);
      void saveSetting(key, next);
    },
    [key],
  );
  return [value, change] as const;
}

/** The downloads without their jobs: those tick with progress and live in `downloadJobsStore`. */
export function useDownloadsManager({
  visible = true,
  onPlayTrack,
  onPlayPath,
  onAddToQueue,
  onAddTrackNext,
  onAddUriToQueue,
}: UseDownloadsManagerOptions) {
  const ytdlpMissing = useSnapshot(toolsStatusStore)?.yt_dlp.available === false;

  const [defaultDir, setDir] = useState('');
  const setDefaultDir = useCallback((dir: string) => {
    setDir(dir);
    void saveSetting('ytdlp_default_dir', dir);
  }, []);
  useEffect(() => {
    void restoreSetting('ytdlp_default_dir', async (saved) =>
      setDir(saved?.trim() || (await invoke<string>('get_default_music_dir'))),
    );
  }, []);
  const [defaultFormat, setDefaultFormat] = useDownloadSetting('ytdlp_default_format', 'original');
  const [defaultBitrate, setDefaultBitrate] = useDownloadSetting('ytdlp_default_bitrate', '0');
  const [defaultFolderStructure, setDefaultFolderStructure] = useDownloadSetting(
    'ytdlp_default_folder_structure',
    'playlist',
  );
  const [autoQueue, saveAutoQueue] = useDownloadSetting('ytdlp_auto_queue', 'false');
  const [autoPlayFirst, saveAutoPlayFirst] = useDownloadSetting('ytdlp_auto_play_first', 'false');
  const [maxConcurrency, saveMaxConcurrency] = useDownloadSetting('ytdlp_max_concurrency', '1');
  const setAutoQueue = useCallback((on: boolean) => saveAutoQueue(String(on)), [saveAutoQueue]);
  const setAutoPlayFirst = useCallback((on: boolean) => saveAutoPlayFirst(String(on)), [saveAutoPlayFirst]);
  const setMaxConcurrency = useCallback(
    (count: MaxConcurrency) => saveMaxConcurrency(String(count)),
    [saveMaxConcurrency],
  );

  const [probeResult, setProbeResult] = useState<YtDlpProbeResultDto | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [isEnqueuing, setIsEnqueuing] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const probeRequestRef = useRef(0);

  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  useEffect(() => {
    if (!opened) return;
    invoke<YtDlpJobDto[]>('ytdlp_list_jobs').then(
      (jobs) => downloadJobsStore.set(jobs),
      logFailure('Failed to load the download queue'),
    );
    if (toolsStatusStore.get()) return;
    getToolsStatus().then(
      (status) => toolsStatusStore.set(status),
      logFailure('Failed to read the external tools status'),
    );
  }, [opened]);

  useToolsUpdated();
  useTauriEvent<YtDlpProgressEvent>(YTDLP_PROGRESS_EVENT, ({ job }) => showJob(job));

  const playItem = useStableCallback((item: YtDlpJobItemDto) => {
    if (item.track) onPlayTrack(item.track);
    else if (item.file_path) onPlayPath(item.file_path);
  });

  const queueItem = useStableCallback(async (item: YtDlpJobItemDto) => {
    if (item.track) await onAddToQueue(item.track);
    else if (item.file_path) await onAddUriToQueue(item.file_path);
  });

  const playItemNext = useStableCallback((item: YtDlpJobItemDto) => {
    if (item.track) onAddTrackNext(item.track);
    else void queueItem(item);
  });

  const probeUrl = useStableCallback(async (url: string): Promise<YtDlpProbeResultDto | null> => {
    const clean = url.trim();
    if (!clean) return null;
    const request = ++probeRequestRef.current;
    const isCurrent = () => request === probeRequestRef.current;
    setIsProbing(true);
    setProbeError(null);
    try {
      const result = await invoke<YtDlpProbeResultDto>('ytdlp_probe_url', { url: clean });
      if (!isCurrent()) return null;
      setProbeResult(result);
      return result;
    } catch (e: unknown) {
      if (isCurrent()) setProbeError(errorMessage(e));
      return null;
    } finally {
      if (isCurrent()) setIsProbing(false);
    }
  });

  /** Forgets the checked link, and the answer of a check that is still running. */
  const clearProbe = useCallback(() => {
    probeRequestRef.current += 1;
    setIsProbing(false);
    setProbeResult(null);
    setProbeError(null);
  }, []);

  /** Runs a command of the queue and keeps its error on screen; answers `null` when it failed. */
  const attempt = useCallback(async <T>(task: () => Promise<T>): Promise<T | null> => {
    try {
      return await task();
    } catch (e: unknown) {
      setEnqueueError(errorMessage(e));
      return null;
    }
  }, []);

  const enqueue = useStableCallback(async (request: YtDlpEnqueueRequest): Promise<YtDlpJobDto | null> => {
    setIsEnqueuing(true);
    setEnqueueError(null);
    const job = await attempt(() => invoke<YtDlpJobDto>('ytdlp_enqueue', { request }));
    if (job) showJob(job);
    setIsEnqueuing(false);
    return job;
  });

  const cancelJob = useStableCallback(async (jobId: string) => {
    await attempt(async () => showJob(await invoke<YtDlpJobDto>('ytdlp_cancel', { jobId })));
  });

  const retryJob = useStableCallback(async (job: YtDlpJobDto) => {
    await enqueue({
      url: job.url,
      title: job.title,
      target_dir: job.dest_dir,
      format: REQUEST_FORMATS.get(job.format) ?? job.format,
      bitrate: job.bitrate === '0' ? '0' : `${job.bitrate}k`,
      download_playlist: job.is_playlist,
      max_items: job.max_items,
      selected_indices: job.selected_indices,
      folder_structure: job.folder_structure,
    });
  });

  const clearFinished = useStableCallback(async () => {
    await attempt(async () => {
      await invoke<number>('ytdlp_clear_finished');
      downloadJobsStore.set((jobs) =>
        jobs.filter((job) => job.state === 'Pending' || job.state === 'Downloading' || job.state === 'Paused'),
      );
    });
  });

  const pickFolder = useStableCallback(async (): Promise<string | null> => {
    const selected = await attempt(() => invoke<string | null>('pick_folder'));
    if (selected) setDefaultDir(selected);
    return selected;
  });

  const openContainingFolder = useStableCallback((filePath: string) => {
    if (filePath) void attempt(() => invoke('open_containing_folder', { filePath }));
  });

  return useShallowMemo({
    ytdlpMissing,
    defaultDir,
    setDefaultDir,
    defaultFormat,
    setDefaultFormat,
    defaultBitrate,
    setDefaultBitrate,
    defaultFolderStructure,
    setDefaultFolderStructure,
    autoQueue: autoQueue === 'true',
    setAutoQueue,
    autoPlayFirst: autoPlayFirst === 'true',
    setAutoPlayFirst,
    maxConcurrency: MAX_CONCURRENCY_CHOICES.find((count) => String(count) === maxConcurrency) ?? 1,
    setMaxConcurrency,
    probeResult,
    isProbing,
    probeError,
    isEnqueuing,
    enqueueError,
    setEnqueueError,
    probeUrl,
    clearProbe,
    enqueue,
    cancelJob,
    retryJob,
    clearFinished,
    pickFolder,
    openContainingFolder,
    playItem,
    playItemNext,
    queueItem,
  });
}

export type DownloadsManager = ReturnType<typeof useDownloadsManager>;
