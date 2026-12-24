import { useEffect, useRef, useState } from 'react';
import { invoke } from '../api/ipc';
import type { PlaybackStatus, TrackRecord } from '../types/player';
import type { ProviderTrackMeta } from '../types/integrations';
import type { SpectralBandTriple, TrackWaveformData } from '../types/analysis';
import { useWaveformDetail } from './useWaveformDetail';

/** Buckets of the seekbar's wave; the backend decodes the same number ahead of time. */
const WAVEFORM_BUCKETS = 960;
const WAVEFORM_SESSION_CACHE_CAP = 64;

export interface UseTrackWaveformOptions {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  isPlayingRadio: boolean;
  isProviderTrack: boolean;
  activeProviderMeta: ProviderTrackMeta | null;
}

/** The FFT wave of the current track (analysed in Rust, cached in SQLite), and its detail for the DJ zoom. */
export function useTrackWaveform({
  status,
  filePath,
  currentPlayingTrack,
  isPlayingRadio,
  isProviderTrack,
  activeProviderMeta,
}: UseTrackWaveformOptions) {
  const waveformCacheRef = useRef<Map<string, { peaks: number[]; bands: SpectralBandTriple[] }>>(new Map());
  const [waveformState, setWaveformState] = useState<{
    key: string | null;
    peaks: number[];
    bands: SpectralBandTriple[];
    isLoading: boolean;
  }>({ key: null, peaks: [], bands: [], isLoading: false });

  const waveformSourcePath = currentPlayingTrack?.path || status.current_track?.uri || filePath || '';
  const waveformTrackId = currentPlayingTrack?.id ?? status.current_track?.track_id ?? null;
  const isTrackLoading = Boolean(status.is_loading);
  const isProviderCached = Boolean(activeProviderMeta?.is_cached);
  const isExplicitUncachedProvider = isProviderTrack && activeProviderMeta !== null && !activeProviderMeta.is_cached;
  const hasStatusDuration = Boolean(status.duration_ms && status.duration_ms > 0);

  useEffect(() => {
    const isHttp =
      waveformSourcePath.startsWith('http://') ||
      waveformSourcePath.startsWith('https://');
    if (isPlayingRadio || !waveformSourcePath || isHttp || isExplicitUncachedProvider) {
      setWaveformState({ key: null, peaks: [], bands: [], isLoading: false });
      return;
    }

    const cacheKey = `${waveformSourcePath}|${waveformTrackId ?? ''}`;
    const cached = waveformCacheRef.current.get(cacheKey);
    if (cached) {
      setWaveformState({ key: cacheKey, peaks: cached.peaks, bands: cached.bands, isLoading: false });
      return;
    }

    // Remote provider audio finishes downloading while `is_loading` is true; wait so
    // the waveform extractor reads the cached local audio file cleanly instead of failing mid-download.
    if (isProviderTrack && isTrackLoading && !isProviderCached) {
      setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: true });
      return;
    }

    let isCancelled = false;
    setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: true });

    invoke<TrackWaveformData>('get_track_waveform', {
      path: waveformSourcePath,
      trackId: waveformTrackId,
      sampleCount: WAVEFORM_BUCKETS,
    })
      .then((data) => {
        if (isCancelled) return;
        if (!data || !Array.isArray(data.peaks) || data.peaks.length === 0) {
          setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: false });
          return;
        }
        const scaledPeaks = data.peaks.map((p) =>
          Math.max(5, Math.min(100, Math.round(p * 1000) / 10))
        );
        const bands = Array.isArray(data.bands) ? data.bands : [];
        if (waveformCacheRef.current.size >= WAVEFORM_SESSION_CACHE_CAP) {
          const oldest = waveformCacheRef.current.keys().next().value;
          if (oldest !== undefined) waveformCacheRef.current.delete(oldest);
        }
        waveformCacheRef.current.set(cacheKey, { peaks: scaledPeaks, bands });
        setWaveformState({ key: cacheKey, peaks: scaledPeaks, bands, isLoading: false });
      })
      .catch(() => {
        if (!isCancelled) {
          setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: false });
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isPlayingRadio, isProviderTrack, isTrackLoading, isProviderCached, isExplicitUncachedProvider, hasStatusDuration, waveformSourcePath, waveformTrackId]);

  const trackWaveformPeaks = waveformState.peaks;
  const trackWaveformBands = waveformState.bands;
  const isWaveformLoading = waveformState.isLoading;
  // Only once this track's overview is in: that has waited for a download, and its decode brings the detail along.
  const hasOverview =
    waveformState.peaks.length > 0 && waveformState.key === `${waveformSourcePath}|${waveformTrackId ?? ''}`;
  const trackWaveformZoom = useWaveformDetail({ path: hasOverview ? waveformSourcePath : null, trackId: waveformTrackId });

  return { trackWaveformPeaks, trackWaveformBands, trackWaveformZoom, isWaveformLoading };
}
