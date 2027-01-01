import React, { useEffect, useRef, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type {
  AlbumCoverUpdatedPayload,
  AlbumRecord,
  AlbumWithStatsRecord,
  CoverSyncDispatchResult,
  CoverSyncProgress,
} from '../types/library';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

const COVER_BATCH_INTERVAL_MS = 500;
const IDLE: CoverSyncProgress = { running: false, processed: 0, total: 0 };

export interface UseLibraryCoverSyncOptions extends Messenger {
  setAlbums: React.Dispatch<React.SetStateAction<AlbumWithStatsRecord[]>>;
  setSelectedAlbumDetail: React.Dispatch<React.SetStateAction<AlbumRecord | null>>;
}

function withNewCover<T extends AlbumRecord>(album: T, covers: ReadonlyMap<number, AlbumCoverUpdatedPayload>): T {
  const cover = covers.get(album.id);
  if (!cover || album.is_placeholder) return album;
  return { ...album, cover_path: cover.cover_path, release_mbid: cover.release_mbid ?? album.release_mbid };
}

/** The background cover download: its progress, and new covers put on the albums in batches. */
export function useLibraryCoverSync({ setAlbums, setSelectedAlbumDetail, showMessage, loc }: UseLibraryCoverSyncOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const pendingCoversRef = useRef(new Map<number, AlbumCoverUpdatedPayload>());
  const batchTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(batchTimerRef.current), []);

  useTauriEvent<AlbumCoverUpdatedPayload>('auralune://album-cover-updated', (payload) => {
    const isBatchWaiting = pendingCoversRef.current.size > 0;
    pendingCoversRef.current.set(payload.album_id, payload);
    if (isBatchWaiting) return;
    batchTimerRef.current = setTimeout(() => {
      const covers = pendingCoversRef.current;
      pendingCoversRef.current = new Map();
      setAlbums((prev) => prev.map((album) => withNewCover(album, covers)));
      setSelectedAlbumDetail((prev) => prev && withNewCover(prev, covers));
    }, COVER_BATCH_INTERVAL_MS);
  });

  const [coverSyncProgress, setCoverSyncProgress] = useState(IDLE);
  const isTriggeringRef = useRef(false);

  useTauriEvent<CoverSyncProgress>('auralune://cover-sync-progress', setCoverSyncProgress);
  useEffect(() => {
    invoke<CoverSyncProgress>('get_cover_sync_progress').then(
      setCoverSyncProgress,
      logFailure('Failed to read cover sync progress'),
    );
  }, []);

  const handleTriggerBackgroundCoverFetch = useStableCallback(async () => {
    if (isTriggeringRef.current || coverSyncProgress.running) return;
    isTriggeringRef.current = true;
    setCoverSyncProgress((prev) => (prev.running ? prev : { ...IDLE, running: true }));
    const isDispatched = await attempt(async () => {
      const result = await invoke<CoverSyncDispatchResult>('trigger_background_cover_fetch');
      setCoverSyncProgress(result.progress);
      if (result.started) showMessage(loc.settings.autoFetchCoversStarted);
      else if (!result.already_running) showMessage(loc.library.syncMissingCoversUpToDate);
    });
    if (!isDispatched) setCoverSyncProgress(IDLE);
    isTriggeringRef.current = false;
  });

  return { coverSyncProgress, handleTriggerBackgroundCoverFetch };
}
