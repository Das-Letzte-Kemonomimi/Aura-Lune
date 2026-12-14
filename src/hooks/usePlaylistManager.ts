import React, { useState, useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { PLAYLISTS_CHANGED_EVENT } from '../state/describePlaylist';
import type { Playlist } from '../types/playlist';
import type { TrackRecord } from '../types/player';
import type { RadioStation } from '../utils/radioStation.ts';
import type { Language, Translations, getTranslations } from '../i18n';
import { fmt } from '../utils/fmt';
import {
  NO_PLAYLIST_ORIGINS,
  mergePlaylistOrigins,
  originsAtPlaylistEntry,
  parsePlaylistOrigins,
  serializePlaylistOrigins,
  withPlaylistEntryRestored,
  withoutPlaylist,
  withoutPlaylistEntry,
  type PlaylistOrigins,
} from '../utils/playlistOrigins';
import { usePersistedState } from './usePersistedState';
import type { ToastAction } from './useToasts';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

export interface UsePlaylistManagerProps {
  language: Language;
  loc: Translations;
  t: ReturnType<typeof getTranslations>;
  showMessage: (msg: string, isError?: boolean, action?: ToastAction) => void;
  setTrackDirectCover?: (c: string | null) => void;
  setActiveTrackId?: (id: number | null) => void;
}

export function usePlaylistManager({
  language: _language,
  loc,
  t,
  showMessage,
  setTrackDirectCover,
  setActiveTrackId,
}: UsePlaylistManagerProps) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<TrackRecord[]>([]);
  const [isPlaylistTracksLoading, setIsPlaylistTracksLoading] = useState(false);
  const playlistTracksRequestRef = useRef(0);
  const selectedPlaylistIdRef = useRef<number | null>(selectedPlaylist?.id ?? null);
  useEffect(() => {
    selectedPlaylistIdRef.current = selectedPlaylist?.id ?? null;
  }, [selectedPlaylist]);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [trackToAddToPlaylist, setTrackToAddToPlaylist] = useState<TrackRecord | null>(null);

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
  const [customRadioStations, setCustomRadioStations] = usePersistedState<RadioStation[]>(
    'auralune_custom_radio_stations',
    [],
    {
      parse: (raw) => {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as RadioStation[]) : undefined;
      },
      serialize: JSON.stringify,
    },
  );
  const [currentRadioStation, setCurrentRadioStation] = useState<RadioStation | null>(null);

  const refreshPlaylists = useCallback(async () => {
    try {
      const list = await invoke<Playlist[]>('list_playlists');
      setPlaylists(list);
      return list;
    } catch (e: unknown) {
      console.warn('Failed to fetch playlists:', errorMessage(e));
      return [];
    }
  }, []);

  useEffect(() => {
    refreshPlaylists();
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, refreshPlaylists);
    return () => window.removeEventListener(PLAYLISTS_CHANGED_EVENT, refreshPlaylists);
  }, [refreshPlaylists]);

  const handlePlayRadioStation = useCallback(async (station: RadioStation) => {
    try {
      setCurrentRadioStation(station);
      if (setTrackDirectCover) setTrackDirectCover(null);
      if (setActiveTrackId) setActiveTrackId(null);
      await invoke('load_radio_stream', {
        url: station.url,
        stationName: station.name,
        stationId: station.id,
        defaultCoverUrl: station.coverUrl ?? null,
        defaultDiscordCoverUrl: station.discordCoverUrl ?? null,
      });
      showMessage(`${station.name} • ${loc.radio.buffering}`);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [setTrackDirectCover, setActiveTrackId, showMessage, loc.radio.buffering, t.common.errorPrefix]);

  const handleSaveCustomStation = useCallback((stationData: { name: string; url: string; genre: string; coverUrl?: string }) => {
    const newStation: RadioStation = {
      id: `custom_${Date.now()}`,
      name: stationData.name,
      url: stationData.url,
      genre: stationData.genre || 'Internet Stream',
      ...(stationData.coverUrl ? { coverUrl: stationData.coverUrl } : {}),
    };
    const updated = [...customRadioStations, newStation];
    setCustomRadioStations(updated);
    showMessage(`${loc.radio.saveStation}: ${newStation.name}`);
  }, [customRadioStations, setCustomRadioStations, showMessage, loc.radio.saveStation]);

  const handleDeleteCustomStation = useCallback((id: string) => {
    const deleted = customRadioStations.find((s) => s.id === id);
    const updated = customRadioStations.filter((s) => s.id !== id);
    setCustomRadioStations(updated);
    if (currentRadioStation?.id === id) {
      setCurrentRadioStation(null);
    }
    if (deleted?.coverUrl && !updated.some((s) => s.coverUrl === deleted.coverUrl)) {
      invoke('delete_radio_cover', { coverUrl: deleted.coverUrl }).catch((e: unknown) =>
        console.warn('Failed to delete radio cover:', errorMessage(e))
      );
    }
  }, [customRadioStations, currentRadioStation, setCustomRadioStations]);

  const handleCreatePlaylist = useCallback(async () => {
    if (!newPlaylistName.trim()) {
      showMessage(t.notifications.playlistNamePrompt, true);
      return;
    }
    try {
      await invoke('create_playlist', { name: newPlaylistName.trim() });
      setNewPlaylistName('');
      await refreshPlaylists();
      showMessage(fmt(t.notifications.playlistCreatedMsg, newPlaylistName.trim()));
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [newPlaylistName, showMessage, t.notifications.playlistNamePrompt, t.notifications.playlistCreatedMsg, t.common.errorPrefix, refreshPlaylists]);

  const handleDeletePlaylist = useCallback(async (playlistId: number, name: string) => {
    try {
      await invoke('delete_playlist', { playlistId });
      setQueueOrigins((prev) => withoutPlaylist(prev, playlistId));
      if (selectedPlaylist?.id === playlistId) {
        playlistTracksRequestRef.current += 1;
        selectedPlaylistIdRef.current = null;
        setIsPlaylistTracksLoading(false);
        setSelectedPlaylist(null);
        setPlaylistTracks([]);
      }
      await refreshPlaylists();
      showMessage(fmt(t.notifications.playlistDeletedMsg, name));
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [selectedPlaylist, setQueueOrigins, showMessage, t.notifications.playlistDeletedMsg, t.common.errorPrefix, refreshPlaylists]);

  const handleOpenPlaylist = useCallback(async (pl: Playlist) => {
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

  const handleAddTrackToPlaylist = useCallback(async (playlistId: number, trackId: number) => {
    try {
      await invoke('add_track_to_playlist', { playlistId, trackId });
      setShowPlaylistModal(false);
      setTrackToAddToPlaylist(null);
      await refreshPlaylists();
      if (selectedPlaylistIdRef.current === playlistId) {
        const reqId = ++playlistTracksRequestRef.current;
        const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId });
        if (playlistTracksRequestRef.current === reqId && selectedPlaylistIdRef.current === playlistId) {
          setPlaylistTracks(tr);
        }
      }
      showMessage(t.notifications.addedToPlaylistMsg);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [showMessage, t.notifications.addedToPlaylistMsg, t.common.errorPrefix, refreshPlaylists]);

  const reloadPlaylistTracks = useCallback(async (playlistId: number) => {
    const reqId = ++playlistTracksRequestRef.current;
    const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId });
    if (playlistTracksRequestRef.current === reqId && selectedPlaylistIdRef.current === playlistId) {
      setPlaylistTracks(tr);
    }
  }, []);

  const handleRemoveTrackFromPlaylist = useCallback(async (playlistId: number, entryIndex: number, trackId: number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      // What the removal makes the queue forget, kept for the undo.
      const forgotten = originsAtPlaylistEntry(queueOriginsRef.current, playlistId, entryIndex);
      await invoke('remove_track_from_playlist', { playlistId, entryIndex, trackId });
      setQueueOrigins((prev) => withoutPlaylistEntry(prev, playlistId, entryIndex));
      await reloadPlaylistTracks(playlistId);
      await refreshPlaylists();
      showMessage(t.notifications.removedFromPlaylistMsg, false, {
        label: t.queue.undo,
        durationMs: UNDO_WINDOW_MS,
        onClick: () => {
          void (async () => {
            try {
              await invoke('insert_track_into_playlist', { playlistId, entryIndex, trackId });
              setQueueOrigins((prev) => withPlaylistEntryRestored(prev, playlistId, entryIndex, forgotten));
              await reloadPlaylistTracks(playlistId);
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
  }, [setQueueOrigins, showMessage, t.notifications.removedFromPlaylistMsg, t.queue.undo, t.common.errorPrefix, refreshPlaylists, reloadPlaylistTracks]);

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
    playlists,
    setPlaylists,
    selectedPlaylist,
    setSelectedPlaylist,
    playlistTracks,
    setPlaylistTracks,
    isPlaylistTracksLoading,
    newPlaylistName,
    setNewPlaylistName,
    showPlaylistModal,
    setShowPlaylistModal,
    trackToAddToPlaylist,
    setTrackToAddToPlaylist,
    queueOrigins,
    recordQueueOrigins,
    customRadioStations,
    setCustomRadioStations,
    currentRadioStation,
    setCurrentRadioStation,
    refreshPlaylists,
    handlePlayRadioStation,
    handleSaveCustomStation,
    handleDeleteCustomStation,
    handleCreatePlaylist,
    handleDeletePlaylist,
    handleOpenPlaylist,
    handleAddTrackToPlaylist,
    handleRemoveTrackFromPlaylist,
    handleExportPlaylistM3u8,
    handleImportPlaylistM3u8,
  };
}
