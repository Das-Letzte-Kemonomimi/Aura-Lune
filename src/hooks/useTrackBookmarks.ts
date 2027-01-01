import { useEffect, useRef, useState } from 'react';
import { invoke } from '../api/ipc';
import type { TrackBookmarkDto } from '../types/player';
import { useStableCallback } from './useStableCallback';

/** The resume point and the cue points of the active track. */
export function useTrackBookmarks(activeTrackId: number | null) {
  const [currentBookmark, setCurrentBookmark] = useState<number | null>(null);
  const [currentTrackBookmarks, setCurrentTrackBookmarks] = useState<TrackBookmarkDto[]>([]);

  /** Number of the newest read: a slow answer about the track before must not replace its points. */
  const newestReadRef = useRef(0);
  const refreshTrackBookmarks = useStableCallback(async () => {
    const read = ++newestReadRef.current;
    const found = activeTrackId
      ? await invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId: activeTrackId }).catch(() => [])
      : [];
    if (newestReadRef.current === read) setCurrentTrackBookmarks(found);
  });

  useEffect(() => {
    void refreshTrackBookmarks();
    if (!activeTrackId) {
      setCurrentBookmark(null);
      return;
    }
    let cancelled = false;
    void invoke<number | null>('get_bookmark', { trackId: activeTrackId })
      .catch(() => null)
      .then((bookmark) => {
        if (!cancelled) setCurrentBookmark(bookmark);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrackId, refreshTrackBookmarks]);

  return { currentBookmark, setCurrentBookmark, currentTrackBookmarks, refreshTrackBookmarks };
}
