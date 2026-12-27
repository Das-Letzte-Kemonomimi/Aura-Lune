import React, { useEffect, useState } from 'react';
import { invoke } from '../api/ipc';
import { getQueueProviderMeta } from '../api/search';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import type { ProviderTrackMeta } from '../types/integrations';
import { isProviderUri } from '../utils/providerUri';
import { trackCoverUrl } from '../utils/trackCover';
import { usePreloadedCover } from './usePreloadedCover';
import { useTauriEvent } from './useTauriEvent';

/** The library song whose own artwork an address names. */
function trackIdOfCover(url: string | null): number | null {
  const id = url?.match(/\/cover\/track\/(\d+)/)?.[1];
  return id ? Number(id) : null;
}

export interface UseTrackCoverOptions {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null | undefined;
  trackDirectCover: string | null;
  setTrackDirectCover: React.Dispatch<React.SetStateAction<string | null>>;
  currentRadioStation?: { name: string; url: string; genre: string; coverUrl?: string } | null;
}

/** Whether a library file, a provider's track or a radio station plays, and the cover that goes with it. */
export function useTrackCover({
  status,
  filePath,
  currentPlayingTrack,
  currentAlbum,
  trackDirectCover,
  setTrackDirectCover,
  currentRadioStation,
}: UseTrackCoverOptions) {
  // Only for a song without an album does the backend have to look whether there is a cover.
  const libraryCover = currentAlbum?.is_placeholder && !currentPlayingTrack?.cover_hash
    ? null
    : currentPlayingTrack ? trackCoverUrl(currentPlayingTrack, currentAlbum) : currentAlbum?.cover_path;

  // Direct track cover fetching (skipped for HTTP radio streams and remote provider URIs)
  useEffect(() => {
    let isCancelled = false;
    const activePath = currentPlayingTrack?.path || filePath || status.current_track?.uri;
    const isRemoteSource = Boolean(
      activePath &&
        (activePath.startsWith('http://') ||
          activePath.startsWith('https://') ||
          isProviderUri(activePath))
    );
    if (activePath && !libraryCover && !isRemoteSource) {
      invoke<string | null>('get_track_cover', { trackPath: activePath })
        .then((cov) => {
          if (!isCancelled) {
            setTrackDirectCover(cov ?? null);
          }
        })
        .catch(() => {
          if (!isCancelled) {
            setTrackDirectCover(null);
          }
        });
    } else {
      setTrackDirectCover(null);
    }
    return () => {
      isCancelled = true;
    };
  }, [currentPlayingTrack?.path, filePath, status.current_track?.uri, libraryCover, setTrackDirectCover]);

  // Radio vs provider track check and current cover resolution
  const activeProviderUri = status.current_track?.uri || '';
  const isProviderTrack = isProviderUri(activeProviderUri);
  const [activeProviderMeta, setActiveProviderMeta] = useState<ProviderTrackMeta | null>(null);

  useEffect(() => {
    setActiveProviderMeta(null);
    if (
      !isProviderTrack ||
      typeof window === 'undefined' ||
      !('__TAURI_INTERNALS__' in window)
    ) {
      return;
    }
    let cancelled = false;
    getQueueProviderMeta([activeProviderUri])
      .then((map) => {
        if (cancelled) return;
        const meta = map?.[activeProviderUri];
        if (meta) setActiveProviderMeta(meta);
      })
      .catch(() => {
        // Best-effort lookup; live status and events fill in anything missing.
      });
    return () => {
      cancelled = true;
    };
  }, [activeProviderUri, isProviderTrack]);

  useTauriEvent<ProviderTrackMeta>(
    'auralune://provider-track-meta-updated',
    (meta) => {
      if (meta?.uri && meta.uri === activeProviderUri) {
        setActiveProviderMeta(meta);
      }
    },
    isProviderTrack && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window,
  );

  const isPlayingRadio = Boolean(
    !isProviderTrack && (
      currentRadioStation ||
      (filePath && (filePath.startsWith('http://') || filePath.startsWith('https://'))) ||
      (status.current_track?.uri && (status.current_track.uri.startsWith('http://') || status.current_track.uri.startsWith('https://')))
    )
  );

  // Until the cover of a new song is found, `trackDirectCover` is still that of the previous one.
  const directCoverOf = trackIdOfCover(trackDirectCover);
  const isPreviousCover = directCoverOf !== null && currentPlayingTrack !== null && directCoverOf !== currentPlayingTrack.id;

  const rawCover = isProviderTrack
    ? (status.provider_cover_url || activeProviderMeta?.cover_url || null)
    : isPlayingRadio
      ? (status.live_stream_cover_url || currentRadioStation?.coverUrl || null)
      : (libraryCover || (isPreviousCover ? null : trackDirectCover) || null);

  const { coverUrl: currentCover, isLoading: isCoverLoading } = usePreloadedCover({
    targetUrl: rawCover,
    fallbackUrl: isPlayingRadio ? (currentRadioStation?.coverUrl ?? null) : null,
    contextKey: isProviderTrack
      ? (status.current_track?.uri || 'provider')
      : isPlayingRadio
        ? (currentRadioStation?.url || status.current_track?.uri || 'radio')
        : 'library',
  });

  return { currentCover, isCoverLoading, isPlayingRadio, isProviderTrack, activeProviderMeta };
}
