import React, { useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { useStableCallback } from './useStableCallback';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import type { LibraryTrackQuery } from '../types/library';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import type { AlbumPlaybackBehavior } from '../types/playback';
import type { TrackStatsData } from '../components/modals/TrackStatsModal';
import type { Translations } from '../i18n';
import { formatTime } from '../utils/timeFormat';
import { albumsById } from '../utils/albumLookup';
import { fmt } from '../utils/fmt';
import { trackCoverUrl } from '../utils/trackCover';
import {
  buildPlaylistOrigins,
  buildShuffledPlaylistOrigins,
  type PlaylistOrigins,
  type PlaylistRef,
} from '../utils/playlistOrigins';
import { useBookmarkActions } from './libraryPlayback/useBookmarkActions';
import { useFilePlayback } from './libraryPlayback/useFilePlayback';
import { useTrackActions } from './libraryPlayback/useTrackActions';

export interface UseLibraryPlaybackActionsOptions {
  updateTracks: (updater: TrackListUpdater) => void;
  albums: AlbumRecord[];
  queue: PlaybackQueue;
  refreshQueue: () => Promise<void>;
  albumPlaybackMode: AlbumPlaybackBehavior;
  /** Remembers which playlist the queue items made by a play action came from. */
  onPlaylistQueued?: (origins: PlaylistOrigins, replace: boolean) => void;
  activeTrackId: number | null;
  setActiveTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  setFilePath: React.Dispatch<React.SetStateAction<string>>;
  /** Takes the active track back from the engine, unless `isWanted` says no by then. */
  restoreActiveTrack: (isWanted: () => boolean) => Promise<void>;
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  desktopNotificationsEnabled: boolean;
  replaygainMode: string;
  listenbrainzEnabled: boolean;
  listenbrainzToken: string;
  setScrobbledTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  lastfmEnabled: boolean;
  lastfmSessionKey: string;
  lastfmCustomKey: string;
  lastfmCustomSecret: string;
  setLastfmScrobbledTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  setCurrentBookmark: React.Dispatch<React.SetStateAction<number | null>>;
  handleSeek: (posMs: number) => Promise<void>;
  handleScanPaths: (
    paths: string[],
    options?: { skipAutoActivate?: boolean },
  ) => Promise<boolean>;
  /** The query of the list on screen, which the backend shuffles as a whole. */
  buildCurrentTrackQuery: (overrides?: Partial<LibraryTrackQuery>) => LibraryTrackQuery;
  statsModalTrack: TrackStatsData | null;
  setStatsModalTrack: React.Dispatch<React.SetStateAction<TrackStatsData | null>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useLibraryPlaybackActions({
  updateTracks,
  albums,
  queue,
  refreshQueue,
  albumPlaybackMode,
  onPlaylistQueued,
  activeTrackId,
  setActiveTrackId,
  setFilePath,
  restoreActiveTrack,
  status,
  setStatus,
  desktopNotificationsEnabled,
  replaygainMode,
  listenbrainzEnabled,
  listenbrainzToken,
  setScrobbledTrackId,
  lastfmEnabled,
  lastfmSessionKey,
  lastfmCustomKey,
  lastfmCustomSecret,
  setLastfmScrobbledTrackId,
  setCurrentBookmark,
  handleSeek,
  handleScanPaths,
  buildCurrentTrackQuery,
  statsModalTrack,
  setStatsModalTrack,
  showMessage,
  loc,
}: UseLibraryPlaybackActionsOptions) {
  const isPlayingLibraryTrackRef = useRef<boolean>(false);

  // Number of the newest start. The song is shown as active before it has loaded, and only the
  // newest start may take that back.
  const newestStartRef = useRef(0);
  /** Begins a start and returns what to call when it failed or was refused. */
  const beginStart = useStableCallback(() => {
    const start = ++newestStartRef.current;
    const isNewest = () => newestStartRef.current === start;
    return async () => {
      if (isNewest()) await restoreActiveTrack(isNewest);
    };
  });

  // Play a library track, with bookmarks, the queue context and the global loop
  const handlePlayLibraryTrack = useStableCallback(async (track: TrackRecord, contextTracks?: TrackRecord[], playlist?: PlaylistRef, startIndexOverride?: number) => {
    if (isPlayingLibraryTrackRef.current) return;
    isPlayingLibraryTrackRef.current = true;
    const safetyTimeout = setTimeout(() => {
      isPlayingLibraryTrackRef.current = false;
    }, 4000);
    const takeBack = beginStart();
    try {
      setActiveTrackId(track.id);
      setFilePath(track.path);

      // 1. Update Discord RPC / MPRIS right away (0 ms), with the cover
      const albumById = albumsById(albums);
      const matchingAlbum = track.album_id != null ? albumById.get(track.album_id) : undefined;
      const appCover = trackCoverUrl(track, matchingAlbum);

      invoke('update_mpris_metadata', {
        title: track.title,
        artist: track.artist,
        album: matchingAlbum?.title || 'Auralune Library',
        durationMs: track.duration_ms,
        artUrl: appCover,
        trackId: track.id,
        albumId: matchingAlbum?.id ?? track.album_id ?? null,
      }).catch((e: unknown) => console.warn('Failed to update MPRIS metadata:', errorMessage(e)));

      // 2. Check bookmark before starting playback so resume seeks silently during preroll (zero 0:00 blip)
      const bookmark = await invoke<number | null>('get_bookmark', { trackId: track.id }).catch(() => null);
      setCurrentBookmark(bookmark ?? null);
      const resumePosMs = bookmark && bookmark > 2000 ? bookmark : null;

      // 3. Manage the playback queue according to albumPlaybackMode and the context
      const effectiveTracks = contextTracks && contextTracks.length > 0 ? contextTracks : [track];
      const buildQueueItems = () =>
        effectiveTracks.map((t, idx) => {
          const alb = t.album_id != null ? albumById.get(t.album_id) : undefined;
          return {
            id: `track-${t.id}-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
            track_id: t.id,
            uri: t.path,
            title: t.title,
            artist: t.artist,
            album: alb?.title || t.album_artist || null,
            duration_ms: t.duration_ms || 0,
          };
        });

      if (albumPlaybackMode === 'replace') {
        const hasValidOverride =
          startIndexOverride !== undefined &&
          startIndexOverride >= 0 &&
          startIndexOverride < effectiveTracks.length;
        const trackIdx = hasValidOverride ? startIndexOverride : effectiveTracks.findIndex((t) => t.id === track.id);
        const startIndex = trackIdx >= 0 ? trackIdx : 0;
        const items = buildQueueItems();
        await invoke('set_queue', {
          items,
          startIndex,
          startPositionMs: resumePosMs,
        });
        // The queue was replaced: what it came from is the playlist, or nothing.
        onPlaylistQueued?.(playlist ? buildPlaylistOrigins(playlist, items) : new Map(), true);
        await refreshQueue();
      } else if (albumPlaybackMode === 'append') {
        const hasValidOverride =
          startIndexOverride !== undefined &&
          startIndexOverride >= 0 &&
          startIndexOverride < effectiveTracks.length;
        const trackIdx = hasValidOverride ? startIndexOverride : effectiveTracks.findIndex((t) => t.id === track.id);
        const offset = trackIdx >= 0 ? trackIdx : 0;
        const items = buildQueueItems();
        await invoke('extend_and_play_queue', {
          items,
          offset,
          startPositionMs: resumePosMs,
        });
        if (playlist) onPlaylistQueued?.(buildPlaylistOrigins(playlist, items), false);
        await refreshQueue();
      } else {
        // 'single' mode: load the track directly without changing the queue
        const loaded = await invoke<boolean>('load_file', { path: track.path });
        // Another file was opened since: everything below would be about the wrong song.
        if (loaded === false) {
          await takeBack();
          return;
        }
        if (resumePosMs !== null) {
          await invoke('seek', { positionMs: resumePosMs, fade: false });
        }
        await invoke('play');
        await refreshQueue();
      }

      if (resumePosMs !== null) {
        showMessage(fmt(loc.notifications.resumedTrack, track.title, formatTime(resumePosMs)));
      } else {
        showMessage(fmt(loc.notifications.startedPlayback, track.title, track.artist));
      }

      // Linux desktop notification (libnotify / D-Bus)
      if (desktopNotificationsEnabled) {
        invoke('show_desktop_notification', {
          title: track.title,
          body: matchingAlbum?.title ? `${track.artist} • ${matchingAlbum.title}` : track.artist,
          icon: null,
        }).catch((e: unknown) => console.warn('Failed to show desktop notification:', errorMessage(e)));
      }

      // ListenBrainz Scrobbler
      setScrobbledTrackId(null);
      if (listenbrainzEnabled && listenbrainzToken) {
        invoke('submit_listenbrainz_playing_now', {
          token: listenbrainzToken,
          artist: track.artist,
          title: track.title,
          album: matchingAlbum?.title || null,
          durationMs: track.duration_ms || null,
        }).catch((e: unknown) => console.warn('ListenBrainz Playing Now error:', errorMessage(e)));
      }

      // Last.fm Scrobbler
      setLastfmScrobbledTrackId(null);
      if (lastfmEnabled && lastfmSessionKey) {
        invoke('lastfm_update_now_playing', {
          request: {
            session_key: lastfmSessionKey,
            artist: track.artist,
            track: track.title,
            album: matchingAlbum?.title || null,
            duration_sec: track.duration_ms ? Math.round(track.duration_ms / 1000) : null,
            timestamp: null,
            api_key: lastfmCustomKey.trim() || null,
            api_secret: lastfmCustomSecret.trim() || null,
          },
        }).catch((e: unknown) => console.warn('Last.fm Now Playing error:', errorMessage(e)));
      }

      // Auto ReplayGain: dynamic choice of album gain vs track gain
      if (replaygainMode === 'Auto') {
        const applyAutoGain = async () => {
          const prevTrack = activeTrackId
            ? await invoke<TrackRecord | null>('get_library_track', { trackId: activeTrackId, path: null })
            : null;
          await invoke('apply_auto_replaygain', {
            isSameAlbum: prevTrack?.album_id != null && prevTrack.album_id === track.album_id,
            isShuffle: Boolean(queue.shuffle),
          });
        };
        applyAutoGain().catch((e: unknown) => console.warn('Auto ReplayGain error:', errorMessage(e)));
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      await takeBack();
    } finally {
      clearTimeout(safetyTimeout);
      isPlayingLibraryTrackRef.current = false;
    }
  });

  const handlePlayAlbum = useStableCallback((albumTracks: TrackRecord[], startIndex: number = 0) => {
    const sorted = [...albumTracks].sort(
      (a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0)
    );
    if (sorted.length > 0) {
      const target = sorted[startIndex] || sorted[0];
      void handlePlayLibraryTrack(target, sorted);
    }
  });

  const handleAddAlbumToQueue = useStableCallback(async (albumTracks: TrackRecord[]) => {
    const sorted = [...albumTracks].sort(
      (a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0)
    );
    if (sorted.length > 0) {
      try {
        await invoke('add_uris_to_queue', { uris: sorted.map((t) => t.path) });
        await refreshQueue();
        showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(sorted.length)));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    }
  });

  // Shuffle and immediately play the whole library or the track context
  const handleShuffleAll = useStableCallback(async (sourceTracks?: TrackRecord[], playlist?: PlaylistRef) => {
    const albumTitleById = new Map(albums.map((a) => [a.id, a.title]));
    const pool = sourceTracks ?? [];

    // The backend shuffles the whole filtered list, of which only one page is loaded.
    if (pool.length === 0 && !playlist) {
      try {
        const active = await invoke<QueueItem | null>('shuffle_library_query', {
          query: buildCurrentTrackQuery({ page: 1, page_size: 50 }),
        });
        if (!active) {
          showMessage(loc.library.empty || 'No tracks to play', true);
          return;
        }
        await refreshQueue();
        await invoke('set_shuffle', { enabled: true });
        setStatus((prev) => ({ ...prev, state: 'Playing' }));
        showMessage(fmt(loc.notifications.playingMsg, active.title));
        return;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return;
      }
    }

    if (pool.length === 0) {
      showMessage(loc.library.empty || 'No tracks to play', true);
      return;
    }

    const shuffled = pool.map((track, originalIndex) => ({ track, originalIndex }));
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const stamp = Date.now();
    const queueItems: QueueItem[] = shuffled.map(({ track: t }, idx) => ({
      id: `track-${t.id}-${stamp}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
      track_id: t.id,
      uri: t.path,
      title: t.title,
      artist: t.artist,
      album: (t.album_id != null ? albumTitleById.get(t.album_id) : undefined) || null,
      duration_ms: (t.duration_ms || 0) > 0 ? t.duration_ms! : 0,
    }));

    try {
      await invoke('set_queue', { items: queueItems, startIndex: 0 });
      await invoke('set_shuffle', { enabled: true });
      await invoke('play');
      onPlaylistQueued?.(
        playlist
          ? buildShuffledPlaylistOrigins(
              playlist,
              queueItems.map((item, idx) => ({
                id: item.id,
                trackId: item.track_id ?? null,
                originalIndex: shuffled[idx].originalIndex,
              })),
            )
          : new Map(),
        true,
      );
      await refreshQueue();
      setActiveTrackId(shuffled[0].track.id);
      setFilePath(shuffled[0].track.path);
      showMessage(
        loc.notifications.shuffledTracksCount
          ? fmt(loc.notifications.shuffledTracksCount, String(shuffled.length))
          : `🔀 Shuffled and started ${shuffled.length} tracks!`
      );
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  const { handleLoadFile, handleLoadAndPlay, handlePickFiles, handleDropPaths } = useFilePlayback({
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
  });
  const { handleSaveBookmark, handleDeleteBookmark, handleJumpToBookmark } = useBookmarkActions({
    activeTrackId,
    status,
    setCurrentBookmark,
    handleSeek,
    showMessage,
    loc,
  });
  const { handleResetTrackPlays, handleOpenContainingFolder, handleSetTrackRating, handleToggleFavorite } = useTrackActions({
    updateTracks,
    statsModalTrack,
    setStatsModalTrack,
    showMessage,
    loc,
  });

  return {
    handleLoadFile,
    handleLoadAndPlay,
    handlePickFiles,
    handleDropPaths,
    handlePlayLibraryTrack,
    handlePlayAlbum,
    handleAddAlbumToQueue,
    handleShuffleAll,
    handleSaveBookmark,
    handleDeleteBookmark,
    handleJumpToBookmark,
    handleResetTrackPlays,
    handleOpenContainingFolder,
    handleSetTrackRating,
    handleToggleFavorite,
  };
}
