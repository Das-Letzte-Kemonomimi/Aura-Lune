import React, { useState, useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { Playlist } from '../../types/playlist';
import { fmt } from '../../utils/fmt';
import {
  withPlaylistRenamed,
  type PlaylistOrigins,
} from '../../utils/playlistOrigins';

import type { UsePlaylistManagerProps } from '../usePlaylistManager';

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

interface Options extends Pick<UsePlaylistManagerProps, 'loc' | 't' | 'showMessage' | 'closeAddToPlaylist'> {
  selectedPlaylistIdRef: React.RefObject<number | null>;
  setQueueOrigins: React.Dispatch<React.SetStateAction<PlaylistOrigins>>;
  refreshPlaylists: () => Promise<Playlist[] | null>;
  reloadPlaylistTracks: (playlistId: number) => Promise<void>;
}

/** Creates, edits, copies, imports and exports playlists. */
export function usePlaylistCrud({
  loc,
  t,
  showMessage,
  closeAddToPlaylist,
  selectedPlaylistIdRef,
  setQueueOrigins,
  refreshPlaylists,
  reloadPlaylistTracks,
}: Options) {
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const handleCreatePlaylist = useCallback(async (input?: CreatePlaylistInput): Promise<number | null> => {
    const rawName = input?.name ?? newPlaylistName;
    const trimmed = rawName.trim();
    if (!trimmed) {
      showMessage(t.notifications.playlistNamePrompt, true);
      return null;
    }
    try {
      const playlistId = await invoke<number>('create_playlist', {
        name: trimmed,
        description: input?.description?.trim() ?? null,
        pinned: input?.pinned ?? null,
      });
      if (input?.coverFilePath) {
        await invoke('set_playlist_cover', { playlistId, filePath: input.coverFilePath });
      }
      if (input?.name === undefined) {
        setNewPlaylistName('');
      }
      await refreshPlaylists();
      showMessage(fmt(t.notifications.playlistCreatedMsg, trimmed));
      return playlistId;
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
      return null;
    }
  }, [newPlaylistName, showMessage, t.notifications.playlistNamePrompt, t.notifications.playlistCreatedMsg, t.common.errorPrefix, refreshPlaylists]);

  const handleCreatePlaylistWithTracks = useCallback(async (name: string, trackIds: number[]) => {
    const trimmed = name.trim();
    if (!trimmed) {
      showMessage(t.notifications.playlistNamePrompt, true);
      return;
    }
    try {
      const playlistId = await invoke<number>('create_playlist_from_tracks', {
        name: trimmed,
        trackIds,
      });
      closeAddToPlaylist?.();
      await refreshPlaylists();
      if (selectedPlaylistIdRef.current === playlistId) {
        await reloadPlaylistTracks(playlistId);
      }
      showMessage(fmt(t.notifications.playlistCreatedMsg, trimmed));
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [closeAddToPlaylist, refreshPlaylists, reloadPlaylistTracks, showMessage, t.common.errorPrefix, t.notifications.playlistCreatedMsg, t.notifications.playlistNamePrompt, selectedPlaylistIdRef]);

  const handleUpdatePlaylistDetails = useCallback(async (
    playlistId: number,
    details: UpdatePlaylistDetailsInput,
  ): Promise<boolean> => {
    const trimmed = details.name.trim();
    if (!trimmed) {
      showMessage(t.notifications.playlistNamePrompt, true);
      return false;
    }
    try {
      await invoke('update_playlist_details', {
        playlistId,
        name: trimmed,
        description: details.description.trim(),
        pinned: details.pinned,
      });
      setQueueOrigins((prev) => withPlaylistRenamed(prev, playlistId, trimmed));
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistUpdatedMsg, trimmed));
      return true;
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
      return false;
    }
  }, [loc.notifications.playlistUpdatedMsg, refreshPlaylists, setQueueOrigins, showMessage, t.common.errorPrefix, t.notifications.playlistNamePrompt]);

  const handleTogglePinPlaylist = useCallback(async (pl: Playlist) => {
    const nextPinned = !pl.pinned;
    try {
      await invoke('set_playlist_pinned', { playlistId: pl.id, pinned: nextPinned });
      await refreshPlaylists();
      showMessage(
        fmt(nextPinned ? loc.notifications.playlistPinnedMsg : loc.notifications.playlistUnpinnedMsg, pl.name),
      );
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.notifications.playlistPinnedMsg, loc.notifications.playlistUnpinnedMsg, refreshPlaylists, showMessage, t.common.errorPrefix]);

  const handleDuplicatePlaylist = useCallback(async (pl: Playlist, newName: string): Promise<number | null> => {
    const trimmed = newName.trim();
    if (!trimmed) {
      showMessage(t.notifications.playlistNamePrompt, true);
      return null;
    }
    try {
      const newId = await invoke<number>('duplicate_playlist', { playlistId: pl.id, newName: trimmed });
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistDuplicatedMsg, trimmed));
      return newId;
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
      return null;
    }
  }, [loc.notifications.playlistDuplicatedMsg, refreshPlaylists, showMessage, t.common.errorPrefix, t.notifications.playlistNamePrompt]);

  const handlePickPlaylistCover = useCallback(async (playlistId: number) => {
    try {
      const filePath = await invoke<string | null>('pick_custom_file', {
        title: loc.playlists.changeCover,
        filter: '*.png *.jpg *.jpeg *.webp *.gif|Image files (*.png, *.jpg, *.jpeg, *.webp, *.gif)',
      });
      if (!filePath) return;
      await invoke<string>('set_playlist_cover', { playlistId, filePath });
      await refreshPlaylists();
      showMessage(loc.notifications.playlistCoverUpdatedMsg);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.notifications.playlistCoverUpdatedMsg, loc.playlists.changeCover, refreshPlaylists, showMessage, t.common.errorPrefix]);

  const handleClearPlaylistCover = useCallback(async (playlistId: number) => {
    try {
      await invoke('clear_playlist_cover', { playlistId });
      await refreshPlaylists();
      showMessage(loc.notifications.playlistCoverClearedMsg);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.notifications.playlistCoverClearedMsg, refreshPlaylists, showMessage, t.common.errorPrefix]);

  const handleExportPlaylistM3u8 = useCallback(async (pl: Playlist) => {
    try {
      const dest = await invoke<string | null>('pick_save_destination', {
        defaultName: `${pl.name}.m3u8`,
        extension: 'm3u8',
      });
      if (!dest) return;

      const msg = await invoke<string>('export_playlist_m3u8', {
        playlistId: pl.id,
        exportPath: dest,
        useRelativePaths: true,
      });
      showMessage(msg);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [showMessage, t.common.errorPrefix]);

  const handleImportPlaylistM3u8 = useCallback(async () => {
    try {
      const filePath = await invoke<string | null>('pick_custom_file', {
        title: loc.playlists.importM3u8,
        filter: '*.m3u *.m3u8|M3U playlist files (*.m3u, *.m3u8)',
      });
      if (!filePath) return;

      const res = await invoke<{
        playlist_id: number;
        playlist_name: string;
        total_entries: number;
        matched_tracks: number;
        missing_tracks: string[];
      }>('import_playlist_m3u8', { filePath });

      await refreshPlaylists();
      showMessage(
        fmt(loc.notifications.m3u8ImportSuccess, res.playlist_name, String(res.matched_tracks), String(res.total_entries))
      );
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.playlists.importM3u8, loc.notifications.m3u8ImportSuccess, refreshPlaylists, showMessage, t.common.errorPrefix]);

  return {
    newPlaylistName,
    setNewPlaylistName,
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
