import { invoke } from '../../api/ipc';
import type { Playlist } from '../../types/playlist';
import { fmt } from '../../utils/fmt';
import { withPlaylistRenamed } from '../../utils/playlistOrigins';
import { useAttempt } from '../useAttempt';
import type { PlaylistStore, UsePlaylistManagerOptions } from '../usePlaylistManager';
import { useStableCallback } from '../useStableCallback';

export interface CreatePlaylistInput {
  name?: string;
  description?: string;
  pinned?: boolean;
  coverFilePath?: string | null;
}

export interface UpdatePlaylistDetailsInput {
  name: string;
  description: string;
  pinned: boolean;
}

interface ImportedPlaylist {
  playlist_name: string;
  total_entries: number;
  matched_tracks: number;
}

/** Creates, edits, copies, imports and exports playlists. */
export function usePlaylistCrud(
  { refreshPlaylists, setQueueOrigins }: PlaylistStore,
  { loc, showMessage }: UsePlaylistManagerOptions,
) {
  const attempt = useAttempt({ showMessage, loc });

  /** Runs a change that needs a name and answers what it answers; `null` without a name or when it failed. */
  const withName = async <T,>(rawName: string, change: (name: string) => Promise<T>): Promise<T | null> => {
    const name = rawName.trim();
    if (!name) {
      showMessage(loc.notifications.playlistNamePrompt, true);
      return null;
    }
    let result: T | null = null;
    await attempt(async () => {
      result = await change(name);
    });
    return result;
  };

  const handleCreatePlaylist = useStableCallback((input: CreatePlaylistInput = {}) =>
    withName(input.name ?? '', async (name) => {
      const playlistId = await invoke<number>('create_playlist', {
        name,
        description: input.description?.trim() ?? null,
        pinned: input.pinned ?? null,
      });
      if (input.coverFilePath) {
        await invoke('set_playlist_cover', { playlistId, filePath: input.coverFilePath });
      }
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistCreatedMsg, name));
      return playlistId;
    }),
  );

  /** Resolves to `false` when the playlist was not created. */
  const handleCreatePlaylistWithTracks = useStableCallback(async (rawName: string, trackIds: number[]) => {
    const isCreated = await withName(rawName, async (name) => {
      await invoke('create_playlist_from_tracks', { name, trackIds });
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistCreatedMsg, name));
      return true;
    });
    return isCreated ?? false;
  });

  const handleUpdatePlaylistDetails = useStableCallback(
    async (playlistId: number, details: UpdatePlaylistDetailsInput): Promise<boolean> => {
      const isSaved = await withName(details.name, async (name) => {
        await invoke('update_playlist_details', {
          playlistId,
          name,
          description: details.description.trim(),
          pinned: details.pinned,
        });
        setQueueOrigins((prev) => withPlaylistRenamed(prev, playlistId, name));
        await refreshPlaylists();
        showMessage(fmt(loc.notifications.playlistUpdatedMsg, name));
        return true;
      });
      return isSaved ?? false;
    },
  );

  const handleTogglePinPlaylist = useStableCallback(async ({ id, name, pinned }: Playlist) => {
    await attempt(async () => {
      await invoke('set_playlist_pinned', { playlistId: id, pinned: !pinned });
      await refreshPlaylists();
      const { playlistPinnedMsg, playlistUnpinnedMsg } = loc.notifications;
      showMessage(fmt(pinned ? playlistUnpinnedMsg : playlistPinnedMsg, name));
    });
  });

  const handleDuplicatePlaylist = useStableCallback((playlist: Playlist, rawName: string) =>
    withName(rawName, async (newName) => {
      const newId = await invoke<number>('duplicate_playlist', { playlistId: playlist.id, newName });
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistDuplicatedMsg, newName));
      return newId;
    }),
  );

  const handlePickPlaylistCover = useStableCallback(async (playlistId: number) => {
    await attempt(async () => {
      const filePath = await invoke<string | null>('pick_custom_file', {
        title: loc.playlists.changeCover,
        filter: '*.png *.jpg *.jpeg *.webp *.gif|Image files (*.png, *.jpg, *.jpeg, *.webp, *.gif)',
      });
      if (!filePath) return;
      await invoke('set_playlist_cover', { playlistId, filePath });
      await refreshPlaylists();
      showMessage(loc.notifications.playlistCoverUpdatedMsg);
    });
  });

  const handleClearPlaylistCover = useStableCallback(async (playlistId: number) => {
    await attempt(async () => {
      await invoke('clear_playlist_cover', { playlistId });
      await refreshPlaylists();
      showMessage(loc.notifications.playlistCoverClearedMsg);
    });
  });

  const handleExportPlaylistM3u8 = useStableCallback(async (playlist: Playlist) => {
    await attempt(async () => {
      const exportPath = await invoke<string | null>('pick_save_destination', {
        defaultName: `${playlist.name}.m3u8`,
        extension: 'm3u8',
      });
      if (!exportPath) return;
      const args = { playlistId: playlist.id, exportPath, useRelativePaths: true };
      showMessage(await invoke<string>('export_playlist_m3u8', args));
    });
  });

  const handleImportPlaylistM3u8 = useStableCallback(async () => {
    await attempt(async () => {
      const filePath = await invoke<string | null>('pick_custom_file', {
        title: loc.playlists.importM3u8,
        filter: '*.m3u *.m3u8|M3U playlist files (*.m3u, *.m3u8)',
      });
      if (!filePath) return;
      const imported = await invoke<ImportedPlaylist>('import_playlist_m3u8', { filePath });
      await refreshPlaylists();
      const { playlist_name: name, matched_tracks: matched, total_entries: total } = imported;
      showMessage(fmt(loc.notifications.m3u8ImportSuccess, name, String(matched), String(total)));
    });
  });

  return {
    handleCreatePlaylist,
    handleCreatePlaylistWithTracks,
    handleUpdatePlaylistDetails,
    handleTogglePinPlaylist,
    handleDuplicatePlaylist,
    handlePickPlaylistCover,
    handleClearPlaylistCover,
    handleExportPlaylistM3u8,
    handleImportPlaylistM3u8,
  };
}
