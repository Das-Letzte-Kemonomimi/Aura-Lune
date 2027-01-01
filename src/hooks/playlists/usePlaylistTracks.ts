import type { MouseEvent } from 'react';
import { invoke } from '../../api/ipc';
import { fmt } from '../../utils/fmt';
import {
  mergePlaylistOrigins,
  originsAtPlaylistEntry,
  withPlaylistEntryRestored,
  withPlaylistReordered,
  withoutPlaylist,
  withoutPlaylistEntries,
  type PlaylistOrigins,
} from '../../utils/playlistOrigins';
import { useAttempt } from '../useAttempt';
import type { PlaylistStore, UsePlaylistManagerOptions } from '../usePlaylistManager';
import { useStableCallback } from '../useStableCallback';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

/** The items with the chosen ones moved into the gap before `insertSlot`. */
function applyPlaylistMove<T>(items: readonly T[], fromIndices: readonly number[], insertSlot: number): T[] {
  const chosen = new Set(fromIndices);
  const isMoved = (_: T, index: number) => chosen.has(index);
  const stays = (_: T, index: number) => !chosen.has(index);
  const before = items.slice(0, insertSlot).filter(stays);
  return [...before, ...items.filter(isMoved), ...items.filter(stays).slice(before.length)];
}

/** Adds, removes and reorders the tracks of a playlist. */
export function usePlaylistTracks(
  {
    openPlaylistIdRef,
    playlistTracks,
    showPlaylistTracks,
    queueOrigins,
    setQueueOrigins,
    refreshPlaylists,
    reloadIfOpen,
  }: PlaylistStore,
  { loc, showMessage, closeAddToPlaylist }: UsePlaylistManagerOptions,
) {
  const attempt = useAttempt({ showMessage, loc });

  /** Shows a saved change of a playlist, in the open playlist and in the list. */
  const showChange = async (playlistId: number) => {
    await reloadIfOpen(playlistId);
    await refreshPlaylists();
  };

  const undoAction = (playlistId: number, putBack: () => Promise<unknown>, origins: (now: PlaylistOrigins) => PlaylistOrigins) => ({
    label: loc.queue.undo,
    durationMs: UNDO_WINDOW_MS,
    onClick: () =>
      void attempt(async () => {
        await putBack();
        setQueueOrigins(origins);
        await showChange(playlistId);
      }),
  });

  /** Undo for a change of many entries: writes the songs as they are now. None while they are not known. */
  const undoToCurrentTracks = (playlistId: number) => {
    if (openPlaylistIdRef.current !== playlistId || playlistTracks.length === 0) return;
    const trackIds = playlistTracks.map((track) => track.id);
    const ownOrigins = new Map([...queueOrigins].filter(([, origin]) => origin.playlistId === playlistId));
    return undoAction(
      playlistId,
      () => invoke('replace_playlist_tracks', { playlistId, trackIds }),
      // Only for this playlist: the queue may have been filled from another one since.
      (now) => mergePlaylistOrigins(withoutPlaylist(now, playlistId), ownOrigins, false),
    );
  };

  const handleAddTrackToPlaylist = useStableCallback(async (playlistId: number, trackId: number) => {
    await attempt(async () => {
      await invoke('add_track_to_playlist', { playlistId, trackId });
      closeAddToPlaylist();
      await showChange(playlistId);
      showMessage(loc.notifications.addedToPlaylistMsg);
    });
  });

  /** Resolves to `false` when the songs were not added. */
  const handleAddTracksToPlaylist = useStableCallback(async (playlistId: number, trackIds: number[]) => {
    if (trackIds.length === 0) return true;
    return attempt(async () => {
      await invoke('add_tracks_to_playlist', { playlistId, trackIds });
      await showChange(playlistId);
      showMessage(fmt(loc.notifications.addedTracksToPlaylistMsg, String(trackIds.length)));
    });
  });

  const handleRemoveTracksFromPlaylist = useStableCallback(async (playlistId: number, entryIndices: number[]) => {
    if (entryIndices.length === 0) return;
    const undo = undoToCurrentTracks(playlistId);
    await attempt(async () => {
      await invoke('remove_tracks_from_playlist', { playlistId, entryIndices });
      setQueueOrigins((prev) => withoutPlaylistEntries(prev, playlistId, entryIndices));
      await showChange(playlistId);
      showMessage(fmt(loc.notifications.removedTracksFromPlaylistMsg, String(entryIndices.length)), false, undo);
    });
  });

  const handleMovePlaylistTracks = useStableCallback(
    async (playlistId: number, fromIndices: number[], insertSlot: number) => {
      if (fromIndices.length === 0) return;
      const before = playlistTracks;
      const show = (tracks: typeof before) => {
        if (openPlaylistIdRef.current === playlistId) showPlaylistTracks(tracks);
      };
      show(applyPlaylistMove(before, fromIndices, insertSlot));
      const isMoved = await attempt(async () => {
        await invoke('move_playlist_tracks', { playlistId, fromIndices, insertSlot });
        setQueueOrigins((prev) => withPlaylistReordered(prev, playlistId, fromIndices, insertSlot, before.length));
        await showChange(playlistId);
      });
      if (!isMoved) show(before);
    },
  );

  const handleReplacePlaylistTracks = useStableCallback(
    async (playlistId: number, trackIds: number[], toastMsg?: string, allowUndo?: boolean) => {
      const undo = allowUndo ? undoToCurrentTracks(playlistId) : undefined;
      await attempt(async () => {
        await invoke('replace_playlist_tracks', { playlistId, trackIds });
        setQueueOrigins((prev) => withoutPlaylist(prev, playlistId));
        await showChange(playlistId);
        showMessage(toastMsg ?? loc.notifications.playlistOrderSavedMsg, false, undo);
      });
    },
  );

  const handleRemoveTrackFromPlaylist = useStableCallback(
    async (playlistId: number, entryIndex: number, trackId: number, e?: MouseEvent) => {
      e?.stopPropagation();
      const args = { playlistId, entryIndex, trackId };
      // What the removal makes the queue forget, kept for the undo.
      const forgotten = originsAtPlaylistEntry(queueOrigins, playlistId, entryIndex);
      await attempt(async () => {
        await invoke('remove_track_from_playlist', args);
        setQueueOrigins((prev) => withoutPlaylistEntries(prev, playlistId, [entryIndex]));
        await showChange(playlistId);
        const undo = undoAction(
          playlistId,
          () => invoke('insert_track_into_playlist', args),
          (now) => withPlaylistEntryRestored(now, playlistId, entryIndex, forgotten),
        );
        showMessage(loc.notifications.removedFromPlaylistMsg, false, undo);
      });
    },
  );

  return {
    handleAddTrackToPlaylist,
    handleAddTracksToPlaylist,
    handleRemoveTracksFromPlaylist,
    handleMovePlaylistTracks,
    handleReplacePlaylistTracks,
    handleRemoveTrackFromPlaylist,
  };
}
