import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting, type SettingKey } from '../api/settings';
import { getToolsStatus, TOOLS_UPDATED_EVENT } from '../api/tools';
import { toolsStatusStore } from '../state/settingsData';
import type {
  YtDlpEnqueueRequest,
  YtDlpItemDoneEvent,
  YtDlpJobDto,
  YtDlpJobItemDto,
  YtDlpProbeResultDto,
  YtDlpProgressEvent,
} from '../types/downloads';
import type { TrackRecord } from '../types/library';
import type { ExternalToolsStatus } from '../types/tools';
import { useShallowMemo } from './useShallowMemo';
import { useTauriEvent } from './useTauriEvent';

export const YTDLP_PROGRESS_EVENT = 'auralune://ytdlp-download-progress';
export const YTDLP_ITEM_DONE_EVENT = 'auralune://ytdlp-download-item-done';

export interface UseDownloadsManagerOptions {
  /** Whether the downloads are on screen. The job list and tool status load the first time. */
  visible?: boolean;
  onLibraryUpdated?: () => void;
  onPlayTrack?: (track: TrackRecord) => void;
  onPlayPath?: (path: string) => void;
  onAddToQueue?: (track: TrackRecord) => void;
  onAddTrackNext?: (track: TrackRecord) => void;
  onAddUriToQueue?: (path: string) => Promise<void> | void;
}

/** Inserts or updates a download job by ID while preserving FIFO order. */
export function upsertDownloadJob(jobs: YtDlpJobDto[], incoming: YtDlpJobDto): YtDlpJobDto[] {
  const idx = jobs.findIndex((j) => j.id === incoming.id);
  if (idx === -1) {
    return [...jobs, incoming];
  }
  const next = jobs.slice();
  next[idx] = incoming;
  return next;
}

/** Saves a preference that already applies on screen; a failure only means it is not remembered. */
function saveSetting(key: SettingKey, value: string): void {
  setSetting(key, value).catch((e: unknown) => console.warn(`Failed to save ${key}:`, errorMessage(e)));
}

export function useDownloadsManager(options: UseDownloadsManagerOptions = {}) {
  const {
    visible = true,
    onLibraryUpdated,
    onPlayTrack,
    onPlayPath,
    onAddToQueue,
    onAddTrackNext,
    onAddUriToQueue,
  } = options;

  const [jobs, setJobs] = useState<YtDlpJobDto[]>([]);
  const [ytdlpMissing, setYtdlpMissing] = useState(false);

  const [defaultDir, setDefaultDirState] = useState('');
  const [defaultFormat, setDefaultFormatState] = useState('original');
  const [defaultBitrate, setDefaultBitrateState] = useState('0');
  const [defaultFolderStructure, setDefaultFolderStructureState] = useState('playlist');
  const [autoQueue, setAutoQueueState] = useState(false);
  const [autoPlayFirst, setAutoPlayFirstState] = useState(false);

  const [probeResult, setProbeResult] = useState<YtDlpProbeResultDto | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [isEnqueuing, setIsEnqueuing] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);

  const autoQueueRef = useRef(autoQueue);
  const autoPlayFirstRef = useRef(autoPlayFirst);
  const playedFirstJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    autoQueueRef.current = autoQueue;
  }, [autoQueue]);

  useEffect(() => {
    autoPlayFirstRef.current = autoPlayFirst;
  }, [autoPlayFirst]);

  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  useEffect(() => {
    if (!opened) return;
    let active = true;

    invoke<YtDlpJobDto[]>('ytdlp_list_jobs')
      .then((list) => {
        if (active && Array.isArray(list)) setJobs(list);
      })
      .catch((e: unknown) => {
        console.warn('Failed to load yt-dlp download queue:', errorMessage(e));
      });

    const known = toolsStatusStore.get();
    (known ? Promise.resolve(known) : getToolsStatus())
      .then((status) => {
        if (active) setYtdlpMissing(!status.yt_dlp.available);
      })
      .catch((e: unknown) => {
        console.warn('Failed to read external tools status:', errorMessage(e));
      });

    return () => {
      active = false;
    };
  }, [opened]);

  // Finished downloads are queued or played by these settings, so they load at once.
  useEffect(() => {
    let active = true;

    void Promise.all([
      getSetting('ytdlp_default_dir').catch(() => null),
      getSetting('ytdlp_default_format').catch(() => null),
      getSetting('ytdlp_default_bitrate').catch(() => null),
      getSetting('ytdlp_default_folder_structure').catch(() => null),
      getSetting('ytdlp_auto_queue').catch(() => null),
      getSetting('ytdlp_auto_play_first').catch(() => null),
      invoke<string>('get_default_music_dir').catch(() => ''),
    ]).then(([savedDir, savedFmt, savedBr, savedLayout, savedAutoQ, savedAutoPlay, fallbackDir]) => {
      if (!active) return;
      const resolvedDir = savedDir?.trim() || fallbackDir || '';
      if (resolvedDir) setDefaultDirState(resolvedDir);
      if (savedFmt) setDefaultFormatState(savedFmt);
      if (savedBr) setDefaultBitrateState(savedBr);
      if (savedLayout) setDefaultFolderStructureState(savedLayout);
      if (savedAutoQ !== null) setAutoQueueState(savedAutoQ === 'true');
      if (savedAutoPlay !== null) setAutoPlayFirstState(savedAutoPlay === 'true');
    });

    return () => {
      active = false;
    };
  }, []);

  useTauriEvent<ExternalToolsStatus>(TOOLS_UPDATED_EVENT, (status) => {
    toolsStatusStore.set(status);
    setYtdlpMissing(!status.yt_dlp.available);
  });

  useTauriEvent<YtDlpProgressEvent>(YTDLP_PROGRESS_EVENT, (payload) => {
    if (!payload?.job) return;
    setJobs((prev) => upsertDownloadJob(prev, payload.job));
  });

  const playItem = useCallback(
    (item: YtDlpJobItemDto) => {
      if (item.track && onPlayTrack) {
        onPlayTrack(item.track);
      } else if (item.file_path && onPlayPath) {
        onPlayPath(item.file_path);
      }
    },
    [onPlayTrack, onPlayPath],
  );

  const playItemNext = useCallback(
    (item: YtDlpJobItemDto) => {
      if (item.track && onAddTrackNext) {
        onAddTrackNext(item.track);
      } else if (item.track && onAddToQueue) {
        onAddToQueue(item.track);
      } else if (item.file_path && onAddUriToQueue) {
        void onAddUriToQueue(item.file_path);
      }
    },
    [onAddTrackNext, onAddToQueue, onAddUriToQueue],
  );

  const queueItem = useCallback(
    async (item: YtDlpJobItemDto) => {
      if (item.track && onAddToQueue) {
        onAddToQueue(item.track);
      } else if (item.file_path && onAddUriToQueue) {
        await onAddUriToQueue(item.file_path);
      }
    },
    [onAddToQueue, onAddUriToQueue],
  );

  useTauriEvent<YtDlpItemDoneEvent>(YTDLP_ITEM_DONE_EVENT, (payload) => {
    if (!payload?.item) return;
    onLibraryUpdated?.();

    const shouldPlayFirst =
      autoPlayFirstRef.current && !playedFirstJobsRef.current.has(payload.job_id);
    if (shouldPlayFirst) {
      playedFirstJobsRef.current.add(payload.job_id);
      playItem(payload.item);
      return;
    }

    if (autoQueueRef.current) {
      void queueItem(payload.item);
    }
  });

  const setDefaultDir = useCallback((dir: string) => {
    setDefaultDirState(dir);
    saveSetting('ytdlp_default_dir', dir);
  }, []);

  const setDefaultFormat = useCallback((fmt: string) => {
    setDefaultFormatState(fmt);
    saveSetting('ytdlp_default_format', fmt);
  }, []);

  const setDefaultBitrate = useCallback((br: string) => {
    setDefaultBitrateState(br);
    saveSetting('ytdlp_default_bitrate', br);
  }, []);

  const setDefaultFolderStructure = useCallback((layout: string) => {
    setDefaultFolderStructureState(layout);
    saveSetting('ytdlp_default_folder_structure', layout);
  }, []);

  const setAutoQueue = useCallback((enabled: boolean) => {
    setAutoQueueState(enabled);
    saveSetting('ytdlp_auto_queue', enabled ? 'true' : 'false');
  }, []);

  const setAutoPlayFirst = useCallback((enabled: boolean) => {
    setAutoPlayFirstState(enabled);
    saveSetting('ytdlp_auto_play_first', enabled ? 'true' : 'false');
  }, []);

  const probeUrl = useCallback(async (url: string): Promise<YtDlpProbeResultDto | null> => {
    const clean = url.trim();
    if (!clean) return null;
    setIsProbing(true);
    setProbeError(null);
    try {
      const result = await invoke<YtDlpProbeResultDto>('ytdlp_probe_url', { url: clean });
      setProbeResult(result);
      return result;
    } catch (e: unknown) {
      setProbeError(errorMessage(e));
      return null;
    } finally {
      setIsProbing(false);
    }
  }, []);

  const clearProbe = useCallback(() => {
    setProbeResult(null);
    setProbeError(null);
  }, []);

  const enqueue = useCallback(async (request: YtDlpEnqueueRequest): Promise<YtDlpJobDto | null> => {
    setIsEnqueuing(true);
    setEnqueueError(null);
    try {
      const job = await invoke<YtDlpJobDto>('ytdlp_enqueue', { request });
      setJobs((prev) => upsertDownloadJob(prev, job));
      return job;
    } catch (e: unknown) {
      setEnqueueError(errorMessage(e));
      return null;
    } finally {
      setIsEnqueuing(false);
    }
  }, []);

  const cancelJob = useCallback(async (jobId: string) => {
    try {
      const updated = await invoke<YtDlpJobDto>('ytdlp_cancel', { jobId });
      setJobs((prev) => upsertDownloadJob(prev, updated));
    } catch (e: unknown) {
      setEnqueueError(errorMessage(e));
    }
  }, []);

  const retryJob = useCallback(
    async (job: YtDlpJobDto) => {
      await enqueue({
        url: job.url,
        title: job.title,
        target_dir: job.dest_dir,
        format: job.format === 'best' ? 'original' : job.format === 'vorbis' ? 'ogg' : job.format,
        bitrate: job.bitrate === '0' ? '0' : `${job.bitrate}k`,
        download_playlist: job.is_playlist,
        folder_structure: job.folder_structure,
      });
    },
    [enqueue],
  );

  const clearFinished = useCallback(async () => {
    try {
      await invoke<number>('ytdlp_clear_finished');
      setJobs((prev) =>
        prev.filter((j) => j.state === 'Pending' || j.state === 'Downloading' || j.state === 'Paused'),
      );
    } catch (e: unknown) {
      setEnqueueError(errorMessage(e));
    }
  }, []);

  const pickFolder = useCallback(async (): Promise<string | null> => {
    try {
      const selected = await invoke<string | null>('pick_folder');
      if (selected) {
        setDefaultDir(selected);
        return selected;
      }
      return null;
    } catch (e: unknown) {
      setEnqueueError(errorMessage(e));
      return null;
    }
  }, [setDefaultDir]);

  const openContainingFolder = useCallback((filePath: string) => {
    if (!filePath) return;
    invoke('open_containing_folder', { filePath }).catch((e: unknown) => {
      setEnqueueError(errorMessage(e));
    });
  }, []);

  return useShallowMemo({
    jobs,
    ytdlpMissing,
    defaultDir,
    setDefaultDir,
    defaultFormat,
    setDefaultFormat,
    defaultBitrate,
    setDefaultBitrate,
    defaultFolderStructure,
    setDefaultFolderStructure,
    autoQueue,
    setAutoQueue,
    autoPlayFirst,
    setAutoPlayFirst,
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
