import React, { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  AlbumCoverUpdatedPayload,
  AlbumRecord,
  AlbumWithStatsRecord,
  CoverSyncDispatchResult,
  CoverSyncProgress,
} from '../types/library';
import type { Translations } from '../i18n';
import { useTauriEvent } from './useTauriEvent';

const COVER_BATCH_INTERVAL_MS = 500;

export interface UseLibraryCoverSyncOptions {
  setAlbums: React.Dispatch<React.SetStateAction<Array<AlbumRecord | AlbumWithStatsRecord>>>;
  setSelectedAlbumDetail: React.Dispatch<React.SetStateAction<AlbumRecord | null>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** The background cover download: its progress, and new covers put on the albums in batches. */
export function useLibraryCoverSync({ setAlbums, setSelectedAlbumDetail, showMessage, loc }: UseLibraryCoverSyncOptions) {
  const pendingCoverUpdatesRef = useRef<Map<number, AlbumCoverUpdatedPayload>>(new Map());
  const coverBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushCoverUpdates = useCallback(() => {
    coverBatchTimerRef.current = null;
    const pending = pendingCoverUpdatesRef.current;
    if (pending.size === 0) return;
    const updates = new Map(pending);
    pending.clear();

    setAlbums((prev) =>
      prev.map((a) => {
        const patch = updates.get(a.id);
        return patch && !a.is_placeholder
          ? { ...a, cover_path: patch.cover_path, release_mbid: patch.release_mbid ?? a.release_mbid }
          : a;
      }),
    );
    setSelectedAlbumDetail((prev) => {
      if (!prev) return prev;
      const patch = updates.get(prev.id);
      return patch && !prev.is_placeholder
        ? { ...prev, cover_path: patch.cover_path, release_mbid: patch.release_mbid ?? prev.release_mbid }
        : prev;
    });
  }, [setAlbums, setSelectedAlbumDetail]);

  useEffect(() => {
    const pendingRef = pendingCoverUpdatesRef;
    const timerRef = coverBatchTimerRef;
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current.clear();
    };
  }, []);

  useTauriEvent<AlbumCoverUpdatedPayload>('auralune://album-cover-updated', (payload) => {
    pendingCoverUpdatesRef.current.set(payload.album_id, payload);
    if (coverBatchTimerRef.current === null) {
      coverBatchTimerRef.current = setTimeout(flushCoverUpdates, COVER_BATCH_INTERVAL_MS);
    }
  });

  const [coverSyncProgress, setCoverSyncProgress] = useState<CoverSyncProgress>({
    running: false,
    processed: 0,
    total: 0,
  });
  const isTriggeringCoverSyncRef = useRef(false);

  useTauriEvent<CoverSyncProgress>('auralune://cover-sync-progress', (progress) => {
    if (progress) setCoverSyncProgress(progress);
  });

  useEffect(() => {
    let active = true;
    invoke<CoverSyncProgress>('get_cover_sync_progress')
      .then((progress) => {
        if (active && progress) setCoverSyncProgress(progress);
      })
      .catch((e: unknown) => console.warn('Failed to read cover sync progress:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  const handleTriggerBackgroundCoverFetch = useCallback(async () => {
    if (isTriggeringCoverSyncRef.current || coverSyncProgress.running) return;
    isTriggeringCoverSyncRef.current = true;
    setCoverSyncProgress((prev) => (prev.running ? prev : { running: true, processed: 0, total: 0 }));
    try {
      const res = await invoke<CoverSyncDispatchResult>('trigger_background_cover_fetch');
      setCoverSyncProgress(res.progress);
      if (res.started) {
        showMessage(loc.settings.autoFetchCoversStarted);
      } else if (!res.already_running) {
        showMessage(loc.library.syncMissingCoversUpToDate);
      }
    } catch (e: unknown) {
      setCoverSyncProgress({ running: false, processed: 0, total: 0 });
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      isTriggeringCoverSyncRef.current = false;
    }
  }, [coverSyncProgress.running, loc.common.errorPrefix, loc.library.syncMissingCoversUpToDate, loc.settings.autoFetchCoversStarted, showMessage]);

  return { coverSyncProgress, handleTriggerBackgroundCoverFetch };
}
