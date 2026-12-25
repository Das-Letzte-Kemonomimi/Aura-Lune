import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';
import type { PlaybackStatus } from '../../types/player';
import type { FoundTrack } from '../../types/library';
import type { QueueItem } from '../../types/queue';
import { basenameOf } from '../../utils/exportPaths';
import { fmt } from '../../utils/fmt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';

/** The library tracks of files that were just added, one entry per path (`null`: not in the library). */
async function findLibraryTracks(paths: string[]): Promise<Array<FoundTrack | null>> {
  return (await invoke<Array<FoundTrack | null> | null>('find_library_tracks', { paths })) ?? [];
}

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  | 'albums'
  | 'trackDirectCover'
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
>;

/** Plays files that were opened, picked or dropped, whether or not they are in the library. */
export function useFilePlayback({
  albums,
  trackDirectCover,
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
  const handleLoadFile = useStableCallback(async (path: string): Promise<boolean> => {
    try {
      setFilePath(path);
      const [found] = await findLibraryTracks([path]);
      const matchingTrack = found?.track;
      setActiveTrackId(matchingTrack ? matchingTrack.id : null);
      const matchingAlbum = matchingTrack ? albums.find((a) => a.id === matchingTrack.album_id) : null;
      const appCover = matchingAlbum?.cover_path || trackDirectCover || null;

      const filename = basenameOf(path);
      const loaded = await invoke<boolean>('load_file', { path });
      if (loaded === false) return false;

      // Only now: the name of a file that is not loaded would stay over the song that is.
      invoke('update_mpris_metadata', {
        title: matchingTrack?.title || filename,
        artist: matchingTrack?.artist || 'Local File',
        album: matchingAlbum?.title || 'Auralune Player',
        durationMs: matchingTrack?.duration_ms || 0,
        artUrl: appCover,
        trackId: matchingTrack?.id ?? null,
        albumId: matchingAlbum?.id ?? matchingTrack?.album_id ?? null,
      }).catch((e: unknown) => console.warn('Failed to update MPRIS metadata:', errorMessage(e)));

      // Linux desktop notification (libnotify / D-Bus)
      if (desktopNotificationsEnabled) {
        invoke('show_desktop_notification', {
          title: matchingTrack?.title || filename,
          body: matchingTrack?.artist || 'Local File',
          icon: null,
        }).catch((e: unknown) => console.warn('Failed to show desktop notification:', errorMessage(e)));
      }

      showMessage(fmt(loc.notifications.fileLoaded, path));
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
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

        const found = await findLibraryTracks(selected);
        const items: QueueItem[] = selected.map((filePath, idx) => {
          const matchingTrack = found[idx]?.track;
          const fname = basenameOf(filePath);
          return {
            id: `picked-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: matchingTrack?.id ?? null,
            uri: filePath,
            title: matchingTrack?.title || fname,
            artist: matchingTrack?.artist || 'Local File',
            album: found[idx]?.album || null,
            duration_ms: matchingTrack?.duration_ms || 0,
          };
        });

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
    try {
      await handleScanPaths(paths, { skipAutoActivate: isSingleAudio });
      if (singlePath && isSingleAudio) {
        const [found] = await findLibraryTracks([singlePath]);
        const matchedTrack = found?.track;
        const targetPath = matchedTrack?.path ?? singlePath;
        const fname = basenameOf(targetPath);
        setActiveTrackId(matchedTrack?.id ?? null);
        setFilePath(targetPath);

        if (albumPlaybackMode === 'single') {
          const loaded = await invoke<boolean>('load_file', { path: targetPath });
          if (loaded === false) return;
          await invoke('play');
        } else {
          const item: QueueItem = {
            id: `drop-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: matchedTrack?.id ?? null,
            uri: targetPath,
            title: matchedTrack?.title || fname,
            artist: matchedTrack?.artist || 'Local File',
            album: found?.album || null,
            duration_ms: matchedTrack?.duration_ms || 0,
          };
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
    }
  });

  return { handleLoadFile, handleLoadAndPlay, handlePickFiles, handleDropPaths };
}
