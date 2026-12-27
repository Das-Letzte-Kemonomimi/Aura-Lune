import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';
import type { PlaybackStatus } from '../../types/player';
import type { QueueItem } from '../../types/queue';
import { fmt } from '../../utils/fmt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';

/** The queue items of files, one per path: the library song, or what the tags of the file say. */
async function describeFiles(paths: string[]): Promise<QueueItem[]> {
  return (await invoke<QueueItem[] | null>('describe_files', { paths })) ?? [];
}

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
  // Player control: load a file directly. False when it failed, or another one was opened since.
  // The host names the file to the desktop controls itself, and only if it is still the last one.
  const handleLoadFile = useStableCallback(async (path: string): Promise<boolean> => {
    const takeBack = beginStart();
    try {
      setFilePath(path);
      // Not awaited before the load: the host decides by the order of the loads which file is the
      // last one, and reading a file on a slow disk can take seconds.
      const described = describeFiles([path]).catch((e: unknown): QueueItem[] => {
        console.warn('Failed to describe the file:', errorMessage(e));
        return [];
      });
      const loaded = await invoke<boolean>('load_file', { path });
      if (loaded === false) {
        await takeBack();
        return false;
      }
      const [item] = await described;
      setActiveTrackId(item?.track_id ?? null);

      // Linux desktop notification (libnotify / D-Bus)
      if (desktopNotificationsEnabled && item) {
        invoke('show_desktop_notification', {
          title: item.title,
          body: item.artist,
          icon: null,
        }).catch((e: unknown) => console.warn('Failed to show desktop notification:', errorMessage(e)));
      }

      showMessage(fmt(loc.notifications.fileLoaded, path));
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      await takeBack();
      return false;
    }
  });

  const handleLoadAndPlay = useStableCallback(async (path: string, seekMs?: number) => {
    const loaded = await handleLoadFile(path);
    if (!loaded) return;
    try {
      await invoke('play');
      if (seekMs !== undefined) {
        await handleSeek(seekMs);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // System audio file picker (kdialog Dolphin / zenity)
  const handlePickFiles = useStableCallback(async () => {
    try {
      const selected = await invoke<string[]>('pick_files');
      if (selected && selected.length > 0) {
        showMessage(fmt(loc.notifications.filesSelectedDolphin, String(selected.length)));
        await handleScanPaths(selected);

        const items = await describeFiles(selected);
        if (albumPlaybackMode === 'replace') {
          await invoke('set_queue', { items, startIndex: 0 });
          await refreshQueue();
        } else if (albumPlaybackMode === 'append') {
          await invoke('extend_and_play_queue', { items, offset: 0 });
          await refreshQueue();
        } else {
          if (!(await handleLoadFile(selected[0]))) return;
          await invoke('play');
          await refreshQueue();
        }
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Dropped files or folders (drag & drop)
  const handleDropPaths = useStableCallback(async (paths: string[]) => {
    if (!paths || paths.length === 0) return;
    const singlePath = paths.length === 1 ? paths[0] : null;
    const isSingleAudio = Boolean(
      singlePath && /\.(flac|mp3|ogg|wav|m4a|aac|opus|alac|aiff|ape|wma)$/i.test(singlePath),
    );
    let takeBack: (() => Promise<void>) | undefined;
    try {
      await handleScanPaths(paths, { skipAutoActivate: isSingleAudio });
      if (singlePath && isSingleAudio) {
        const [item] = await describeFiles([singlePath]);
        if (!item) return;
        takeBack = beginStart();
        setActiveTrackId(item.track_id ?? null);
        setFilePath(item.uri);

        if (albumPlaybackMode === 'single') {
          const loaded = await invoke<boolean>('load_file', { path: item.uri });
          if (loaded === false) {
            await takeBack();
            return;
          }
          await invoke('play');
        } else {
          if (albumPlaybackMode === 'append') {
            await invoke('extend_and_play_queue', { items: [item], offset: 0 });
          } else {
            await invoke('set_queue', { items: [item], startIndex: 0 });
          }
        }
        await refreshQueue();
        const nextStatus = await invoke<PlaybackStatus | null>('get_status').catch(() => null);
        if (nextStatus) {
          setStatus(nextStatus);
        }
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      await takeBack?.();
    }
  });

  return { handleLoadFile, handleLoadAndPlay, handlePickFiles, handleDropPaths };
}
