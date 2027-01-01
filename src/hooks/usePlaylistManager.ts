import { useEffect, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../api/ipc';
import { PLAYLISTS_CHANGED_EVENT } from '../state/describePlaylist';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { TrackRecord } from '../types/library';
import type { Playlist } from '../types/playlist';
import { fmt } from '../utils/fmt';
import {
  NO_PLAYLIST_ORIGINS,
  mergePlaylistOrigins,
  parsePlaylistOrigins,
  serializePlaylistOrigins,
  withoutPlaylist,
  type PlaylistOrigins,
} from '../utils/playlistOrigins';
import { usePlaylistCrud } from './playlists/usePlaylistCrud';
import { usePlaylistTracks } from './playlists/usePlaylistTracks';
import { useRadioStations } from './playlists/useRadioStations';
import { useAttempt, type Messenger } from './useAttempt';
import { usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';
import { useWindowEvent } from './useWindowEvent';

export type { CreatePlaylistInput, UpdatePlaylistDetailsInput } from './playlists/usePlaylistCrud';

export interface UsePlaylistManagerOptions extends Messenger {
  /** Closes the "add to playlist" dialog once the songs are in. */
  closeAddToPlaylist: () => void;
  /** Goes up each time the library was loaded: songs and covers may have changed. */
  libraryVersion: number;
}

export type PlaylistStore = ReturnType<typeof usePlaylistStore>;

/** The playlists, the open one with its songs, and which playlist the songs of the queue came from. */
function usePlaylistStore({ showMessage, loc, libraryVersion }: UsePlaylistManagerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const openPlaylistIdRef = useRef<number | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<TrackRecord[]>([]);
  const [isPlaylistTracksLoading, setIsPlaylistTracksLoading] = useState(false);
  /** Number of the newest read of the songs; the answers of older ones are dropped. */
  const newestReadRef = useRef(0);

  // Keep the source alongside the persisted queue item ids so playlist actions survive restarts.
  const [queueOrigins, setQueueOrigins] = usePersistedState<PlaylistOrigins>(
    'auralune_queue_playlist_origins',
    NO_PLAYLIST_ORIGINS,
    { parse: parsePlaylistOrigins, serialize: serializePlaylistOrigins },
  );
  const recordQueueOrigins = useStableCallback((added: PlaylistOrigins, replace: boolean) =>
    setQueueOrigins((prev) => mergePlaylistOrigins(prev, added, replace)),
  );

  /** Shows these songs in the open playlist. Songs still being read are out of date by now. */
  const showPlaylistTracks = (tracks: TrackRecord[]) => {
    newestReadRef.current += 1;
    setPlaylistTracks(tracks);
  };

  const closePlaylist = () => {
    openPlaylistIdRef.current = null;
    setSelectedPlaylist(null);
    setIsPlaylistTracksLoading(false);
    showPlaylistTracks([]);
  };

  /** Reads the songs of the open playlist. Rejects when that failed and nothing newer was asked for. */
  const readTracks = async (playlistId: number) => {
    const read = ++newestReadRef.current;
    try {
      const tracks = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId });
      if (newestReadRef.current === read) setPlaylistTracks(tracks);
    } catch (e: unknown) {
      if (newestReadRef.current === read) throw e;
    } finally {
      // Also ends the loading of a playlist that this read overtook.
      if (newestReadRef.current === read) setIsPlaylistTracksLoading(false);
    }
  };

  /** Shows a saved change. A failed read is not a failed change, so it is only logged. */
  const reloadIfOpen = async (playlistId: number) => {
    if (openPlaylistIdRef.current !== playlistId) return;
    await readTracks(playlistId).catch(logFailure('Failed to reload the open playlist'));
  };

  /** Reads the list of playlists again. `null` when that failed. */
  const refreshPlaylists = useStableCallback(async (): Promise<Playlist[] | null> => {
    try {
      const list = await invoke<Playlist[]>('list_playlists');
      setPlaylists(list);
      setSelectedPlaylist((open) => list.find((playlist) => playlist.id === open?.id) ?? open);
      return list;
    } catch (e: unknown) {
      console.warn('Failed to fetch playlists:', errorMessage(e));
      return null;
    }
  });
  useEffect(() => void refreshPlaylists(), [refreshPlaylists]);
  useWindowEvent(PLAYLISTS_CHANGED_EVENT, () => void refreshPlaylists());

  useEffect(() => subscribeTrackUpdates((updater) => setPlaylistTracks((prev) => updater(prev))), []);

  /** After a restored backup or a change of the library: loads the list and the open playlist again, or closes one that is gone. */
  const reloadPlaylists = useStableCallback(async () => {
    const list = await refreshPlaylists();
    const openId = openPlaylistIdRef.current;
    if (openId === null || list === null) return;
    if (list.some((playlist) => playlist.id === openId)) await reloadIfOpen(openId);
    else closePlaylist();
  });
  useEffect(() => {
    if (libraryVersion > 0) void reloadPlaylists();
  }, [libraryVersion, reloadPlaylists]);

  const handleOpenPlaylist = useStableCallback(async (playlist: Playlist) => {
    // Clicking the playlist that is already open must not reload it.
    if (openPlaylistIdRef.current === playlist.id) return;
    openPlaylistIdRef.current = playlist.id;
    setSelectedPlaylist(playlist);
    setPlaylistTracks([]);
    setIsPlaylistTracksLoading(true);
    await attempt(() => readTracks(playlist.id));
  });

  const handleDeletePlaylist = useStableCallback(async (playlistId: number, name: string) => {
    await attempt(async () => {
      await invoke('delete_playlist', { playlistId });
      setQueueOrigins((prev) => withoutPlaylist(prev, playlistId));
      if (openPlaylistIdRef.current === playlistId) closePlaylist();
      await refreshPlaylists();
      showMessage(fmt(loc.notifications.playlistDeletedMsg, name));
    });
  });

  return {
    playlists,
    selectedPlaylist,
    openPlaylistIdRef,
    playlistTracks,
    showPlaylistTracks,
    isPlaylistTracksLoading,
    queueOrigins,
    setQueueOrigins,
    recordQueueOrigins,
    refreshPlaylists,
    reloadIfOpen,
    reloadPlaylists,
    handleOpenPlaylist,
    handleDeletePlaylist,
  };
}

export function usePlaylistManager(options: UsePlaylistManagerOptions) {
  const store = usePlaylistStore(options);
  const crud = usePlaylistCrud(store, options);
  const trackActions = usePlaylistTracks(store, options);
  const radio = useRadioStations(options);

  return {
    playlists: store.playlists,
    selectedPlaylist: store.selectedPlaylist,
    playlistTracks: store.playlistTracks,
    isPlaylistTracksLoading: store.isPlaylistTracksLoading,
    queueOrigins: store.queueOrigins,
    recordQueueOrigins: store.recordQueueOrigins,
    refreshPlaylists: store.refreshPlaylists,
    reloadPlaylists: store.reloadPlaylists,
    handleOpenPlaylist: store.handleOpenPlaylist,
    handleDeletePlaylist: store.handleDeletePlaylist,
    ...crud,
    ...trackActions,
    ...radio,
  };
}
