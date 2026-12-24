import React, { useCallback, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  AlbumRecord,
  AlbumWithStatsRecord,
  LibrarySummary,
  LibraryTrackPage,
  SampleTrackDto,
  TrackRecord,
} from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import { clearRecapCache } from '../state/recapCache';
import { broadcastTrackUpdate } from '../state/trackUpdates';

/** Queue id of the song shown while the library is empty. */
export const SAMPLE_TRACK_ID = 'default-sample-track-skrzydla-biale';

const EMPTY_SUMMARY: LibrarySummary = {
  total_tracks: 0,
  total_albums: 0,
  total_duration_ms: 0,
};

export interface UseLibraryDataOptions {
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: (id: number | null) => void;
}

/** What the library holds: albums, totals, the page of tracks on screen and, once needed, all tracks. */
export function useLibraryData({ setStatus, setFilePath, setActiveTrackId }: UseLibraryDataOptions) {
  const [tracks, setTracksState] = useState<TrackRecord[]>([]);
  const [albums, setAlbums] = useState<Array<AlbumRecord | AlbumWithStatsRecord>>([]);
  const [librarySummary, setLibrarySummary] = useState<LibrarySummary>(EMPTY_SUMMARY);
  const [trackPage, setTrackPage] = useState<LibraryTrackPage | null>(null);
  /** An update of single tracks (rating, favourite, play count) also reaches the page on screen and fetched views. */
  const setTracks = useCallback((next: React.SetStateAction<TrackRecord[]>) => {
    setTracksState(next);
    if (typeof next === 'function') {
      setTrackPage((page) => page && { ...page, tracks: next(page.tracks) });
      broadcastTrackUpdate(next);
    }
  }, []);
  /** Goes up with every reload, so the page on screen is read again. */
  const [libraryVersion, setLibraryVersion] = useState<number>(0);
  const fullTracksLoadedRef = useRef<boolean>(false);
  const loadingFullTracksRef = useRef<Promise<TrackRecord[]> | null>(null);
  const lastSelfReloadAtRef = useRef<number>(0);

  const albumById = useMemo(() => {
    const map = new Map<number, AlbumRecord | AlbumWithStatsRecord>();
    for (const a of albums) {
      map.set(a.id, a);
    }
    return map;
  }, [albums]);

  const trackById = useMemo(() => {
    const map = new Map<number, TrackRecord>();
    for (const t of tracks) {
      map.set(t.id, t);
    }
    if (trackPage) {
      for (const t of trackPage.tracks) {
        if (!map.has(t.id)) map.set(t.id, t);
      }
    }
    return map;
  }, [tracks, trackPage]);

  const trackByPath = useMemo(() => {
    const map = new Map<string, TrackRecord>();
    for (const t of tracks) {
      map.set(t.path, t);
    }
    if (trackPage) {
      for (const t of trackPage.tracks) {
        if (!map.has(t.path)) map.set(t.path, t);
      }
    }
    return map;
  }, [tracks, trackPage]);

  const ensureFullTracksLoaded = useCallback(async (force = false): Promise<TrackRecord[]> => {
    if (!force && fullTracksLoadedRef.current) return tracks;
    if (loadingFullTracksRef.current) return loadingFullTracksRef.current;
    const promise = invoke<TrackRecord[]>('get_library_tracks')
      .then((all) => {
        const list = all ?? [];
        fullTracksLoadedRef.current = true;
        setTracks(list);
        return list;
      })
      .finally(() => {
        loadingFullTracksRef.current = null;
      });
    loadingFullTracksRef.current = promise;
    return promise;
  }, [setTracks, tracks]);

  const activateFirstTrack = useCallback((first: TrackRecord) => {
    setStatus((prev) => {
      const isSampleTrack = !prev.current_track?.track_id && (
        prev.current_track?.id === SAMPLE_TRACK_ID ||
        prev.current_track?.title === 'Skrzydła Białe'
      );
      if (isSampleTrack && prev.state !== 'Playing') {
        setActiveTrackId(first.id);
        setFilePath(first.path);
        invoke('set_active_track', { trackId: first.id }).catch((e: unknown) =>
          console.warn('Failed to set active track:', errorMessage(e))
        );
        return {
          ...prev,
          position_ms: 0,
          duration_ms: first.duration_ms,
          current_track: {
            id: `track-${first.id}`,
            uri: first.path,
            track_id: first.id,
            title: first.title,
            artist: first.artist,
            album: null,
            duration_ms: first.duration_ms,
          },
        };
      }
      return prev;
    });
  }, [setActiveTrackId, setFilePath, setStatus]);

  const loadSampleIfEmpty = useCallback(async () => {
    try {
      const sample = await invoke<SampleTrackDto | null>('get_sample_track');
      if (sample) {
        setStatus((prev) => {
          if (prev.current_track?.title && prev.current_track.title !== 'Skrzydła Białe') {
            return prev;
          }
          if (prev.state === 'Playing') return prev;
          return {
            ...prev,
            duration_ms: sample.duration_ms,
            current_track: {
              id: SAMPLE_TRACK_ID,
              uri: sample.path,
              track_id: null,
              title: sample.title,
              artist: sample.artist,
              album: sample.album,
              duration_ms: sample.duration_ms,
            },
          };
        });
        setFilePath(sample.path);
      }
    } catch (sampleErr) {
      console.warn('Failed to fetch the default test track:', sampleErr);
    }
  }, [setFilePath, setStatus]);

  const loadLibrary = useCallback(async ({ skipAutoActivate = false }: { skipAutoActivate?: boolean } = {}) => {
    try {
      lastSelfReloadAtRef.current = Date.now();
      clearRecapCache();
      const [summary, statsAlbums] = await Promise.all([
        invoke<LibrarySummary | undefined>('get_library_summary'),
        invoke<AlbumWithStatsRecord[] | undefined>('get_library_albums_with_stats'),
      ]);

      if (summary && typeof summary.total_tracks === 'number') {
        setLibrarySummary(summary);
        setAlbums(statsAlbums ?? []);
        setLibraryVersion((v) => v + 1);
        if (fullTracksLoadedRef.current) {
          void ensureFullTracksLoaded(true).catch((e: unknown) =>
            console.warn('Failed to refresh full tracks cache:', errorMessage(e))
          );
        }
        if (summary.total_tracks === 0) {
          await loadSampleIfEmpty();
        } else if (!skipAutoActivate) {
          invoke<LibraryTrackPage | undefined>('query_library_tracks', {
            query: { sort_field: 'default', sort_order: 'asc', page: 1, page_size: 1 },
          })
            .then((firstPage) => {
              if (firstPage?.tracks?.[0]) activateFirstTrack(firstPage.tracks[0]);
            })
            .catch((e: unknown) => console.warn('Failed to preselect the first track:', errorMessage(e)));
        }
        return;
      }

      // Fallback for unit tests that only mock `get_library_tracks` / `get_library_albums`.
      const [t, a] = await Promise.all([
        invoke<TrackRecord[]>('get_library_tracks'),
        invoke<AlbumRecord[]>('get_library_albums'),
      ]);
      const safeTracks = t ?? [];
      const safeAlbums = a ?? [];
      fullTracksLoadedRef.current = true;
      setTracks(safeTracks);
      setAlbums(safeAlbums);
      setLibrarySummary({
        total_tracks: safeTracks.length,
        total_albums: safeAlbums.length,
        total_duration_ms: safeTracks.reduce((acc, tr) => acc + (tr.duration_ms || 0), 0),
      });
      setLibraryVersion((v) => v + 1);

      if (safeTracks.length === 0) {
        await loadSampleIfEmpty();
      } else if (!skipAutoActivate) {
        activateFirstTrack(safeTracks[0]);
      }
    } catch (e: unknown) {
      console.warn('Failed to load the library:', errorMessage(e));
    }
  }, [activateFirstTrack, ensureFullTracksLoaded, loadSampleIfEmpty, setTracks]);

  return {
    tracks,
    setTracks,
    albums,
    setAlbums,
    librarySummary,
    setLibrarySummary,
    trackPage,
    setTrackPage,
    libraryVersion,
    lastSelfReloadAtRef,
    albumById,
    trackById,
    trackByPath,
    ensureFullTracksLoaded,
    loadLibrary,
  };
}
