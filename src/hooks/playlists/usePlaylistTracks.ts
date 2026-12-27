import React, { useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { Playlist } from '../../types/playlist';
import type { TrackRecord } from '../../types/player';
import { fmt } from '../../utils/fmt';
import {
  originsAtPlaylistEntry,
  withPlaylistEntryRestored,
  withPlaylistReordered,
  withoutPlaylist,
  withoutPlaylistEntries,
  withoutPlaylistEntry,
  type PlaylistOrigins,
} from '../../utils/playlistOrigins';

import type { UsePlaylistManagerProps } from '../usePlaylistManager';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

function applyPlaylistMove<T>(items: readonly T[], fromIndices: readonly number[], insertSlot: number): T[] {
  const len = items.length;
  const selected = new Set(fromIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < len));
  if (selected.size === 0 || len === 0) return [...items];

  const clampedSlot = Math.max(0, Math.min(len, insertSlot));
  const beforeSlot = [...selected].filter((i) => i < clampedSlot).length;
  const target = clampedSlot - beforeSlot;

  const moved: T[] = [];
  const remaining: T[] = [];
  items.forEach((item, idx) => {
    if (selected.has(idx)) moved.push(item);
    else remaining.push(item);
  });
  return [...remaining.slice(0, target), ...moved, ...remaining.slice(target)];
}

interface Options extends Pick<UsePlaylistManagerProps, 'loc' | 't' | 'showMessage' | 'closeAddToPlaylist'> {
  selectedPlaylistIdRef: React.RefObject<number | null>;
  setQueueOrigins: React.Dispatch<React.SetStateAction<PlaylistOrigins>>;
  refreshPlaylists: () => Promise<Playlist[] | null>;
  reloadPlaylistTracks: (playlistId: number) => Promise<void>;
  playlistTracksRef: React.RefObject<TrackRecord[]>;
  playlistTracksRequestRef: React.RefObject<number>;
  queueOriginsRef: React.RefObject<PlaylistOrigins>;
  setPlaylistTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
}

/** Adds, removes and reorders the tracks of a playlist. */
export function usePlaylistTracks({
  loc,
  t,
  showMessage,
  closeAddToPlaylist,
  selectedPlaylistIdRef,
  setQueueOrigins,
  refreshPlaylists,
  reloadPlaylistTracks,
  playlistTracksRef,
  playlistTracksRequestRef,
  queueOriginsRef,
  setPlaylistTracks,
}: Options) {
  /** Shows added songs. They are saved by then, so a failed read is not a failed add. */
  const showAddedTracks = useCallback(async (playlistId: number) => {
    if (selectedPlaylistIdRef.current !== playlistId) return;
    try {
      await reloadPlaylistTracks(playlistId);
    } catch (e: unknown) {
      console.warn('Failed to reload the open playlist:', errorMessage(e));
    }
  }, [reloadPlaylistTracks, selectedPlaylistIdRef]);

  const handleAddTrackToPlaylist = useCallback(async (playlistId: number, trackId: number) => {
    try {
      await invoke('add_track_to_playlist', { playlistId, trackId });
      closeAddToPlaylist?.();
      await refreshPlaylists();
      await showAddedTracks(playlistId);
      showMessage(t.notifications.addedToPlaylistMsg);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [closeAddToPlaylist, showMessage, t.notifications.addedToPlaylistMsg, t.common.errorPrefix, refreshPlaylists, showAddedTracks]);

  /** Resolves to `false` when the songs were not added. */
  const handleAddTracksToPlaylist = useCallback(async (playlistId: number, trackIds: number[]): Promise<boolean> => {
    if (trackIds.length === 0) return true;
    try {
      await invoke<number>('add_tracks_to_playlist', { playlistId, trackIds });
      await showAddedTracks(playlistId);
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.addedTracksToPlaylistMsg, String(trackIds.length)));
      return true;
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
      return false;
    }
  }, [loc.notifications.addedTracksToPlaylistMsg, refreshPlaylists, showAddedTracks, showMessage, t.common.errorPrefix]);

  const handleRemoveTracksFromPlaylist = useCallback(async (playlistId: number, entryIndices: number[]) => {
    if (entryIndices.length === 0) return;
    const prevTracks = playlistTracksRef.current;
    const prevTrackIds = prevTracks.map((tr) => tr.id);
    const prevOrigins = queueOriginsRef.current;
    const hadLoadedSnapshot = selectedPlaylistIdRef.current === playlistId && prevTracks.length > 0;
    try {
      await invoke('remove_tracks_from_playlist', { playlistId, entryIndices });
      setQueueOrigins((prev) => withoutPlaylistEntries(prev, playlistId, entryIndices));
      if (selectedPlaylistIdRef.current === playlistId) {
        await reloadPlaylistTracks(playlistId);
      }
      await refreshPlaylists();
      showMessage(
        fmt(loc.notifications.removedTracksFromPlaylistMsg, String(entryIndices.length)),
        false,
        hadLoadedSnapshot
          ? {
              label: t.queue.undo,
              durationMs: UNDO_WINDOW_MS,
              onClick: () => {
                void (async () => {
                  try {
                    await invoke('replace_playlist_tracks', { playlistId, trackIds: prevTrackIds });
                    setQueueOrigins(prevOrigins);
                    if (selectedPlaylistIdRef.current === playlistId) {
                      await reloadPlaylistTracks(playlistId);
                    }
                    await refreshPlaylists();
                  } catch (err: unknown) {
                    showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
                  }
                })();
              },
            }
          : undefined,
      );
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.notifications.removedTracksFromPlaylistMsg, refreshPlaylists, reloadPlaylistTracks, setQueueOrigins, showMessage, t.common.errorPrefix, t.queue.undo, playlistTracksRef, queueOriginsRef, selectedPlaylistIdRef]);

  const handleMovePlaylistTracks = useCallback(async (playlistId: number, fromIndices: number[], insertSlot: number) => {
    if (fromIndices.length === 0) return;
    const prevTracks = playlistTracksRef.current;
    const totalLen = prevTracks.length;
    if (selectedPlaylistIdRef.current === playlistId && totalLen > 0) {
      // Songs still being read have the old order.
      playlistTracksRequestRef.current += 1;
      setPlaylistTracks(applyPlaylistMove(prevTracks, fromIndices, insertSlot));
    }
    try {
      await invoke('move_playlist_tracks', { playlistId, fromIndices, insertSlot });
      setQueueOrigins((prev) => withPlaylistReordered(prev, playlistId, fromIndices, insertSlot, totalLen));
      if (selectedPlaylistIdRef.current === playlistId) await reloadPlaylistTracks(playlistId);
      await refreshPlaylists();
    } catch (err: unknown) {
      if (selectedPlaylistIdRef.current === playlistId) {
        setPlaylistTracks(prevTracks);
      }
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [refreshPlaylists, reloadPlaylistTracks, setQueueOrigins, showMessage, t.common.errorPrefix, playlistTracksRef, playlistTracksRequestRef, setPlaylistTracks, selectedPlaylistIdRef]);

  const handleReplacePlaylistTracks = useCallback(async (
    playlistId: number,
    trackIds: number[],
    toastMsg?: string,
    allowUndo = false,
  ) => {
    const prevTracks = playlistTracksRef.current;
    const prevTrackIds = prevTracks.map((tr) => tr.id);
    const prevOrigins = queueOriginsRef.current;
    const canUndo = allowUndo && selectedPlaylistIdRef.current === playlistId && prevTracks.length > 0;
    try {
      await invoke('replace_playlist_tracks', { playlistId, trackIds });
      setQueueOrigins((prev) => withoutPlaylist(prev, playlistId));
      if (selectedPlaylistIdRef.current === playlistId) {
        await reloadPlaylistTracks(playlistId);
      }
      await refreshPlaylists();
      showMessage(
        toastMsg ?? loc.notifications.playlistOrderSavedMsg,
        false,
        canUndo
          ? {
              label: t.queue.undo,
              durationMs: UNDO_WINDOW_MS,
              onClick: () => {
                void (async () => {
                  try {
                    await invoke('replace_playlist_tracks', { playlistId, trackIds: prevTrackIds });
                    setQueueOrigins(prevOrigins);
                    if (selectedPlaylistIdRef.current === playlistId) {
                      await reloadPlaylistTracks(playlistId);
                    }
                    await refreshPlaylists();
                  } catch (err: unknown) {
                    showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
                  }
                })();
              },
            }
          : undefined,
      );
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [loc.notifications.playlistOrderSavedMsg, refreshPlaylists, reloadPlaylistTracks, setQueueOrigins, showMessage, t.common.errorPrefix, t.queue.undo, playlistTracksRef, queueOriginsRef, selectedPlaylistIdRef]);

  const handleRemoveTrackFromPlaylist = useCallback(async (playlistId: number, entryIndex: number, trackId: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      // What the removal makes the queue forget, kept for the undo.
      const forgotten = originsAtPlaylistEntry(queueOriginsRef.current, playlistId, entryIndex);
      await invoke('remove_track_from_playlist', { playlistId, entryIndex, trackId });
      setQueueOrigins((prev) => withoutPlaylistEntry(prev, playlistId, entryIndex));
      if (selectedPlaylistIdRef.current === playlistId) {
        await reloadPlaylistTracks(playlistId);
      }
      await refreshPlaylists();
      showMessage(t.notifications.removedFromPlaylistMsg, false, {
        label: t.queue.undo,
        durationMs: UNDO_WINDOW_MS,
        onClick: () => {
          void (async () => {
            try {
              await invoke('insert_track_into_playlist', { playlistId, entryIndex, trackId });
              setQueueOrigins((prev) => withPlaylistEntryRestored(prev, playlistId, entryIndex, forgotten));
              if (selectedPlaylistIdRef.current === playlistId) {
                await reloadPlaylistTracks(playlistId);
              }
              await refreshPlaylists();
            } catch (err: unknown) {
              showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
            }
          })();
        },
      });
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [setQueueOrigins, showMessage, t.notifications.removedFromPlaylistMsg, t.queue.undo, t.common.errorPrefix, refreshPlaylists, reloadPlaylistTracks, queueOriginsRef, selectedPlaylistIdRef]);

  return {
    handleAddTrackToPlaylist,
    handleAddTracksToPlaylist,
    handleRemoveTracksFromPlaylist,
    handleMovePlaylistTracks,
    handleReplacePlaylistTracks,
    handleRemoveTrackFromPlaylist,
  };
}
