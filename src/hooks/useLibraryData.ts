import React, { useCallback, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../api/ipc';
import type {
  AlbumWithStatsRecord,
  LibrarySummary,
  LibraryTrackPage,
  SampleTrackDto,
  TrackRecord,
} from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import { clearRecapCache } from '../state/recapCache';
import { broadcastTrackUpdate, type TrackListUpdater } from '../state/trackUpdates';
import { useStableCallback } from './useStableCallback';

/** Queue id of the song shown while the library is empty. */
export const SAMPLE_TRACK_ID = 'default-sample-track-skrzydla-biale';
const SAMPLE_TITLE = 'Skrzydła Białe';

const EMPTY_SUMMARY: LibrarySummary = {
  youtube_songs_without_album: 0,
  total_tracks: 0,
  total_albums: 0,
  total_duration_ms: 0,
};

/** Whether the song shown while the library is empty is there, not playing: a library song may replace it. */
function showsIdleSample({ state, current_track: shown }: PlaybackStatus): boolean {
  if (state === 'Playing' || !shown || shown.track_id) return false;
  return shown.id === SAMPLE_TRACK_ID || shown.title === SAMPLE_TITLE;
}

/** Whether nothing of the listener's own is shown or playing, so the sample may be put there. */
function hasRoomForSample({ state, current_track: shown }: PlaybackStatus): boolean {
  return state !== 'Playing' && (!shown?.title || shown.title === SAMPLE_TITLE);
}

export interface UseLibraryDataOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: (id: number | null) => void;
}

/** What the library holds: albums, totals and the page of tracks on screen. The whole track list stays in the database. */
export function useLibraryData({ status, setStatus, setFilePath, setActiveTrackId }: UseLibraryDataOptions) {
  const [albums, setAlbums] = useState<AlbumWithStatsRecord[]>([]);
  const [librarySummary, setLibrarySummary] = useState(EMPTY_SUMMARY);
  const [trackPage, setTrackPage] = useState<LibraryTrackPage | null>(null);
  /** Applies a change of single tracks (rating, favourite, play count) to the page on screen and to every view that fetched its own. */
  const updateTracks = useCallback((updater: TrackListUpdater) => {
    setTrackPage((page) => page && { ...page, tracks: updater(page.tracks) });
    broadcastTrackUpdate(updater);
  }, []);
  /** Goes up with every reload, so the page on screen is read again. */
  const [libraryVersion, setLibraryVersion] = useState(0);
  const lastSelfReloadAtRef = useRef(0);
  const latestLoadRef = useRef(0);

  const albumById = useMemo(() => new Map(albums.map((album) => [album.id, album])), [albums]);

  const activateFirstTrack = useStableCallback((first: TrackRecord) => {
    if (!showsIdleSample(status)) return;
    setActiveTrackId(first.id);
    setFilePath(first.path);
    invoke('set_active_track', { trackId: first.id }).catch(logFailure('Failed to set active track'));
    setStatus((prev) => {
      if (!showsIdleSample(prev)) return prev;
      const { id, path, title, artist, duration_ms } = first;
      return {
        ...prev,
        position_ms: 0,
        duration_ms,
        current_track: { id: `track-${id}`, uri: path, track_id: id, title, artist, album: null, duration_ms },
      };
    });
  });

  const showSample = useStableCallback(({ path, title, artist, album, duration_ms }: SampleTrackDto) => {
    if (!hasRoomForSample(status)) return;
    setFilePath(path);
    setStatus((prev) => {
      if (!hasRoomForSample(prev)) return prev;
      return {
        ...prev,
        duration_ms,
        current_track: { id: SAMPLE_TRACK_ID, uri: path, track_id: null, title, artist, album, duration_ms },
      };
    });
  });

  /** Reads the totals and the albums; `null` when that failed. */
  const readLibrary = async (): Promise<LibrarySummary | null> => {
    const load = ++latestLoadRef.current;
    lastSelfReloadAtRef.current = Date.now();
    clearRecapCache();
    try {
      const [summary, statsAlbums] = await Promise.all([
        invoke<LibrarySummary>('get_library_summary'),
        invoke<AlbumWithStatsRecord[]>('get_library_albums_with_stats'),
      ]);
      // A load that was overtaken may have read the library before its last change.
      if (load === latestLoadRef.current) {
        setLibrarySummary(summary);
        setAlbums(statsAlbums);
      }
      return summary;
    } catch (e: unknown) {
      console.warn('Failed to load the library:', errorMessage(e));
      return null;
    } finally {
      // The track page is read on its own, and shows its own error if it fails too.
      setLibraryVersion((v) => v + 1);
    }
  };

  const loadLibrary = useStableCallback(async ({ skipAutoActivate = false }: { skipAutoActivate?: boolean } = {}) => {
    const summary = await readLibrary();
    if (summary?.total_tracks === 0) {
      const sample = await invoke<SampleTrackDto | null>('get_sample_track').catch(
        logFailure('Failed to fetch the default test track'),
      );
      if (sample) showSample(sample);
    } else if (summary && !skipAutoActivate) {
      const query = { sort_field: 'default', sort_order: 'asc', page: 1, page_size: 1 };
      invoke<LibraryTrackPage>('query_library_tracks', { query }).then(({ tracks }) => {
        const first = tracks.at(0);
        if (first) activateFirstTrack(first);
      }).catch(logFailure('Failed to preselect the first track'));
    }
  });

  return {
    updateTracks,
    albums,
    setAlbums,
    librarySummary,
    setLibrarySummary,
    trackPage,
    setTrackPage,
    libraryVersion,
    lastSelfReloadAtRef,
    albumById,
    loadLibrary,
  };
}
