import { useCallback, useEffect, useState } from 'react';
import { invoke } from '../api/ipc';
import type { TrackBookmarkDto } from '../types/player';

/** The resume point and the cue points of the active track. */
export function useTrackBookmarks(activeTrackId: number | null) {
  const [currentBookmark, setCurrentBookmark] = useState<number | null>(null);
  const [currentTrackBookmarks, setCurrentTrackBookmarks] = useState<TrackBookmarkDto[]>([]);

  useEffect(() => {
    if (!activeTrackId) {
      setCurrentBookmark(null);
      setCurrentTrackBookmarks([]);
      return;
    }
    let cancelled = false;
    invoke<number | null>('get_bookmark', { trackId: activeTrackId })
      .then((b) => {
        if (!cancelled) setCurrentBookmark(b ?? null);
      })
      .catch(() => {
        if (!cancelled) setCurrentBookmark(null);
      });

    invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId: activeTrackId })
      .then((bms) => {
        if (!cancelled) setCurrentTrackBookmarks(bms ?? []);
      })
      .catch(() => {
        if (!cancelled) setCurrentTrackBookmarks([]);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTrackId]);

  const refreshTrackBookmarks = useCallback(() => {
    if (activeTrackId) {
      invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId: activeTrackId })
        .then((bms) => setCurrentTrackBookmarks(bms ?? []))
        .catch(() => setCurrentTrackBookmarks([]));
    }
  }, [activeTrackId]);

  return { currentBookmark, setCurrentBookmark, currentTrackBookmarks, refreshTrackBookmarks };
}
