import { useState, useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { PLAYLISTS_CHANGED_EVENT } from '../state/describePlaylist';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { Playlist } from '../types/playlist';
import type { TrackRecord } from '../types/player';
import type { Language, Translations, getTranslations } from '../i18n';
import { fmt } from '../utils/fmt';
import {
  NO_PLAYLIST_ORIGINS,
  mergePlaylistOrigins,
  parsePlaylistOrigins,
  serializePlaylistOrigins,
  withoutPlaylist,
  type PlaylistOrigins,
} from '../utils/playlistOrigins';
import { usePersistedState } from './usePersistedState';
import type { ToastAction } from './useToasts';

import { usePlaylistCrud } from './playlists/usePlaylistCrud';
import { usePlaylistTracks } from './playlists/usePlaylistTracks';
import { useRadioStations } from './playlists/useRadioStations';

export type { CreatePlaylistInput, UpdatePlaylistDetailsInput } from './playlists/usePlaylistCrud';

export interface UsePlaylistManagerProps {
  language: Language;
  loc: Translations;
  t: ReturnType<typeof getTranslations>;
  showMessage: (msg: string, isError?: boolean, action?: ToastAction) => void;
  setTrackDirectCover?: (c: string | null) => void;
  setActiveTrackId?: (id: number | null) => void;
  /** Closes the "add to playlist" dialog once the songs are in. */
  closeAddToPlaylist?: () => void;
  /** Goes up each time the library was loaded: songs and covers may have changed. */
  libraryVersion?: number;
}

export function usePlaylistManager({
  language: _language,
  loc,
  t,
  showMessage,
  setTrackDirectCover,
  setActiveTrackId,
  closeAddToPlaylist,
  libraryVersion = 0,
}: UsePlaylistManagerProps) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<TrackRecord[]>([]);
  const [isPlaylistTracksLoading, setIsPlaylistTracksLoading] = useState(false);
  const playlistTracksRequestRef = useRef(0);
  const playlistTracksRef = useRef(playlistTracks);
  useEffect(() => {
    playlistTracksRef.current = playlistTracks;
  }, [playlistTracks]);
  const selectedPlaylistIdRef = useRef<number | null>(selectedPlaylist?.id ?? null);
  useEffect(() => {
    selectedPlaylistIdRef.current = selectedPlaylist?.id ?? null;
  }, [selectedPlaylist]);

  // Keep the source alongside the persisted queue item ids so playlist actions survive restarts.
  const [queueOrigins, setQueueOrigins] = usePersistedState<PlaylistOrigins>(
    'auralune_queue_playlist_origins',
    NO_PLAYLIST_ORIGINS,
    { parse: parsePlaylistOrigins, serialize: serializePlaylistOrigins },
  );
  const queueOriginsRef = useRef(queueOrigins);
  useEffect(() => {
    queueOriginsRef.current = queueOrigins;
  }, [queueOrigins]);
  const recordQueueOrigins = useCallback(
    (added: PlaylistOrigins, replace: boolean) => setQueueOrigins((prev) => mergePlaylistOrigins(prev, added, replace)),
    [setQueueOrigins],
  );
  const closePlaylist = useCallback(() => {
    playlistTracksRequestRef.current += 1;
    selectedPlaylistIdRef.current = null;
    setIsPlaylistTracksLoading(false);
    setSelectedPlaylist(null);
    setPlaylistTracks([]);
  }, []);

  /** Reads the list of playlists again. `null` when that failed. */
  const refreshPlaylists = useCallback(async (): Promise<Playlist[] | null> => {
    try {
      const list = await invoke<Playlist[]>('list_playlists');
      setPlaylists(list);
      const openId = selectedPlaylistIdRef.current;
      if (openId !== null) {
        const refreshed = list.find((pl) => pl.id === openId);
        if (refreshed) {
          setSelectedPlaylist(refreshed);
        }
      }
      return list;
    } catch (e: unknown) {
      console.warn('Failed to fetch playlists:', errorMessage(e));
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshPlaylists();
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, refreshPlaylists);
    return () => window.removeEventListener(PLAYLISTS_CHANGED_EVENT, refreshPlaylists);
  }, [refreshPlaylists]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setPlaylistTracks((prev) => (prev.length > 0 ? updater(prev) : prev));
      }),
    [],
  );

  const reloadPlaylistTracks = useCallback(async (playlistId: number) => {
    const reqId = ++playlistTracksRequestRef.current;
    try {
      const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId });
      if (playlistTracksRequestRef.current === reqId && selectedPlaylistIdRef.current === playlistId) {
        setPlaylistTracks(tr);
      }
    } finally {
      // Also ends the loading of a playlist that this request overtook.
      if (playlistTracksRequestRef.current === reqId) setIsPlaylistTracksLoading(false);
    }
  }, []);

  /** After a restored backup or a change of the library: loads the list and the open playlist again, or closes one that is gone. */
  const reloadPlaylists = useCallback(async () => {
    const list = await refreshPlaylists();
    const openId = selectedPlaylistIdRef.current;
    if (openId === null || list === null) return;
    if (!list.some((pl) => pl.id === openId)) {
      closePlaylist();
      return;
    }
    try {
      await reloadPlaylistTracks(openId);
    } catch (e: unknown) {
      console.warn('Failed to reload the open playlist:', errorMessage(e));
    }
  }, [closePlaylist, refreshPlaylists, reloadPlaylistTracks]);

  useEffect(() => {
    if (libraryVersion > 0) void reloadPlaylists();
  }, [libraryVersion, reloadPlaylists]);

  const handleOpenPlaylist = useCallback(async (pl: Playlist) => {
    // Clicking the playlist that is already open must not reload it.
    if (selectedPlaylistIdRef.current === pl.id) return;
    const requestId = ++playlistTracksRequestRef.current;
    selectedPlaylistIdRef.current = pl.id;
    setSelectedPlaylist(pl);
    setPlaylistTracks([]);
    setIsPlaylistTracksLoading(true);
    try {
      const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId: pl.id });
      if (playlistTracksRequestRef.current === requestId) {
        setPlaylistTracks(tr);
      }
    } catch (err: unknown) {
      if (playlistTracksRequestRef.current === requestId) {
        showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
      }
    } finally {
      if (playlistTracksRequestRef.current === requestId) {
        setIsPlaylistTracksLoading(false);
      }
    }
  }, [showMessage, t.common.errorPrefix]);

  const handleDeletePlaylist = useCallback(async (playlistId: number, name: string) => {
    try {
      await invoke('delete_playlist', { playlistId });
      setQueueOrigins((prev) => withoutPlaylist(prev, playlistId));
      if (selectedPlaylist?.id === playlistId) {
        closePlaylist();
      }
      await refreshPlaylists();
      showMessage(fmt(t.notifications.playlistDeletedMsg, name));
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [closePlaylist, selectedPlaylist, setQueueOrigins, showMessage, t.notifications.playlistDeletedMsg, t.common.errorPrefix, refreshPlaylists]);

  const shared = {
    loc,
    t,
    showMessage,
    closeAddToPlaylist,
    selectedPlaylistIdRef,
    setQueueOrigins,
    refreshPlaylists,
    reloadPlaylistTracks,
  };
  const crud = usePlaylistCrud(shared);
  const trackActions = usePlaylistTracks({
    ...shared,
    playlistTracksRef,
    playlistTracksRequestRef,
    queueOriginsRef,
    setPlaylistTracks,
  });
  const radio = useRadioStations({ loc, t, showMessage, setTrackDirectCover, setActiveTrackId });

  return {
    playlists,
    setPlaylists,
    selectedPlaylist,
    setSelectedPlaylist,
    playlistTracks,
    setPlaylistTracks,
    isPlaylistTracksLoading,
    queueOrigins,
    recordQueueOrigins,
    refreshPlaylists,
    reloadPlaylists,
    handleDeletePlaylist,
    handleOpenPlaylist,
    ...crud,
    ...trackActions,
    ...radio,
  };
}
