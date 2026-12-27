import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { broadcastTrackUpdate, type TrackListUpdater } from '../state/trackUpdates';

/** Queue id of the song shown while the library is empty. */
export const SAMPLE_TRACK_ID = 'default-sample-track-skrzydla-biale';

const EMPTY_SUMMARY: LibrarySummary = {
  youtube_songs_without_album: 0,
  total_tracks: 0,
  total_albums: 0,
  total_duration_ms: 0,
};

export interface UseLibraryDataOptions {
  status?: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: (id: number | null) => void;
}

/** What the library holds: albums, totals and the page of tracks on screen. The whole track list stays in the database. */
export function useLibraryData({ status, setStatus, setFilePath, setActiveTrackId }: UseLibraryDataOptions) {
  const statusRef = useRef<PlaybackStatus | undefined>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const [albums, setAlbums] = useState<Array<AlbumRecord | AlbumWithStatsRecord>>([]);
  const [librarySummary, setLibrarySummary] = useState<LibrarySummary>(EMPTY_SUMMARY);
  const [trackPage, setTrackPage] = useState<LibraryTrackPage | null>(null);
  /** Applies a change of single tracks (rating, favourite, play count) to the page on screen and to every view that fetched its own. */
  const updateTracks = useCallback((updater: TrackListUpdater) => {
    setTrackPage((page) => page && { ...page, tracks: updater(page.tracks) });
    broadcastTrackUpdate(updater);
  }, []);
  /** Goes up with every reload, so the page on screen is read again. */
  const [libraryVersion, setLibraryVersion] = useState<number>(0);
  const lastSelfReloadAtRef = useRef<number>(0);

  const albumById = useMemo(() => {
    const map = new Map<number, AlbumRecord | AlbumWithStatsRecord>();
    for (const a of albums) {
      map.set(a.id, a);
    }
    return map;
  }, [albums]);

  const activateFirstTrack = useCallback((first: TrackRecord) => {
    const current = statusRef.current;
    const isSampleTrack = current && !current.current_track?.track_id && (
      current.current_track?.id === SAMPLE_TRACK_ID ||
      current.current_track?.title === 'Skrzydła Białe'
    );
    if (!isSampleTrack || current.state === 'Playing') return;

    setActiveTrackId(first.id);
    setFilePath(first.path);
    invoke('set_active_track', { trackId: first.id }).catch((e: unknown) =>
      console.warn('Failed to set active track:', errorMessage(e))
    );
    setStatus((prev) => {
      const stillSample = !prev.current_track?.track_id && (
        prev.current_track?.id === SAMPLE_TRACK_ID ||
        prev.current_track?.title === 'Skrzydła Białe'
      );
      if (!stillSample || prev.state === 'Playing') return prev;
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

      const loaded = summary ?? EMPTY_SUMMARY;
      setLibrarySummary(loaded);
      setAlbums(statsAlbums ?? []);
      setLibraryVersion((v) => v + 1);
      if (loaded.total_tracks === 0) {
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
    } catch (e: unknown) {
      console.warn('Failed to load the library:', errorMessage(e));
      // The track page is read on its own, and shows its own error if it fails too.
      setLibraryVersion((v) => v + 1);
    }
  }, [activateFirstTrack, loadSampleIfEmpty]);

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
