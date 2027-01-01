import { errorMessage, invoke, logFailure } from '../../api/ipc';
import { useAttempt } from '../useAttempt';
import { useStableCallback } from '../useStableCallback';
import type { PlaybackStatus } from '../../types/playback';
import type { QueueItem } from '../../types/queue';
import { fmt } from '../../utils/fmt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';
import { notifyDesktop } from './nowPlaying';

const AUDIO_FILE = /\.(flac|mp3|ogg|wav|m4a|aac|opus|alac|aiff|ape|wma)$/i;

/** The queue items of files, one per path: the library song, or what the tags of the file say. */
const describeFiles = (paths: string[]) => invoke<QueueItem[]>('describe_files', { paths });

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  | 'setFilePath'
  | 'setActiveTrackId'
  | 'setStatus'
  | 'desktopNotificationsEnabled'
  | 'albumPlaybackMode'
  | 'refreshQueue'
  | 'handleSeek'
  | 'handleScanPaths'
  | 'showMessage'
  | 'loc'
> & {
  /** Marks the start of a song and returns what to call when it failed or was refused. */
  beginStart: () => () => Promise<void>;
};

/** Plays files that were opened, picked or dropped, whether or not they are in the library. */
export function useFilePlayback({
  beginStart,
  setFilePath,
  setActiveTrackId,
  setStatus,
  desktopNotificationsEnabled,
  albumPlaybackMode,
  refreshQueue,
  handleSeek,
  handleScanPaths,
  showMessage,
  loc,
}: Options) {
  const attempt = useAttempt({ showMessage, loc });

  // Player control: load a file directly. False when it failed, or another one was opened since.
  // The host names the file to the desktop controls itself, and only if it is still the last one.
  const handleLoadFile = useStableCallback(async (path: string): Promise<boolean> => {
    const takeBack = beginStart();
    setFilePath(path);
    // Not awaited before the load: the host decides by the order of the loads which file is the
    // last one, and reading a file on a slow disk can take seconds.
    const described = describeFiles([path])
      .then((items) => items.at(0))
      .catch(logFailure('Failed to describe the file'));
    const isLoaded = await invoke<boolean>('load_file', { path }).catch((e: unknown) => {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    });
    if (!isLoaded) {
      await takeBack();
      return false;
    }
    const item = await described;
    setActiveTrackId(item?.track_id ?? null);
    if (desktopNotificationsEnabled && item) notifyDesktop(item.title, item.artist);
    showMessage(fmt(loc.notifications.fileLoaded, path));
    return true;
  });

  const handleLoadAndPlay = useStableCallback(async (path: string, seekMs?: number) => {
    if (!(await handleLoadFile(path))) return;
    await attempt(async () => {
      await invoke('play');
      if (seekMs !== undefined) await handleSeek(seekMs);
    });
  });

  const playInQueue = (items: QueueItem[]) =>
    albumPlaybackMode === 'append'
      ? invoke('extend_and_play_queue', { items, offset: 0 })
      : invoke('set_queue', { items, startIndex: 0 });

  // System audio file picker (kdialog Dolphin / zenity)
  const handlePickFiles = useStableCallback(async () => {
    await attempt(async () => {
      const selected = await invoke<string[]>('pick_files');
      if (selected.length === 0) return;
      showMessage(fmt(loc.notifications.filesSelectedDolphin, String(selected.length)));
      await handleScanPaths(selected);

      if (albumPlaybackMode === 'single') {
        if (!(await handleLoadFile(selected[0]))) return;
        await invoke('play');
      } else {
        await playInQueue(await describeFiles(selected));
      }
      await refreshQueue();
    });
  });

  /** Plays a dropped song. False when another file was opened since. */
  const playDropped = async (item: QueueItem) => {
    setActiveTrackId(item.track_id);
    setFilePath(item.uri);
    if (albumPlaybackMode === 'single') {
      if (!(await invoke<boolean>('load_file', { path: item.uri }))) return false;
      await invoke('play');
    } else {
      await playInQueue([item]);
    }
    await refreshQueue();
    await invoke<PlaybackStatus>('get_status').then(setStatus).catch(logFailure('Failed to read the status'));
    return true;
  };

  // Dropped files or folders (drag & drop): a single song plays at once.
  const handleDropPaths = useStableCallback(async (paths: string[]) => {
    const song = paths.length === 1 && AUDIO_FILE.test(paths[0]) ? paths[0] : null;
    await attempt(async () => {
      await handleScanPaths(paths, { skipAutoActivate: song !== null });
      const item = song === null ? undefined : (await describeFiles([song])).at(0);
      if (!item) return;
      const takeBack = beginStart();
      let isPlaying = false;
      try {
        isPlaying = await playDropped(item);
      } finally {
        if (!isPlaying) await takeBack();
      }
    });
  });

  return { handleLoadFile, handleLoadAndPlay, handlePickFiles, handleDropPaths };
}
