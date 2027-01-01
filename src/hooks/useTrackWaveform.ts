import { useState } from 'react';
import { invoke } from '../api/ipc';
import type { SpectralBandTriple, TrackWaveformData } from '../types/analysis';
import type { ProviderTrackMeta } from '../types/integrations';
import type { TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import { isStreamUri } from '../utils/radioStation';
import { useLoad } from './useLoad';
import type { PlayingSource } from './useTrackCover';
import { useWaveformDetail } from './useWaveformDetail';

/** Buckets of the seekbar's wave; the backend decodes the same number ahead of time. */
const WAVEFORM_BUCKETS = 960;
const MAX_KEPT_WAVES = 64;

interface Wave {
  peaks: number[];
  bands: SpectralBandTriple[];
}

const NO_WAVE: Wave = { peaks: [], bands: [] };

/** A peak of 0…1 as the bar height in percent; quiet parts stay visible. */
const barHeight = (peak: number) => Math.max(5, Math.min(100, Math.round(peak * 1000) / 10));

/** The file to draw: that of the library song, or what the engine or the caller names. */
function playingFile({ currentPlayingTrack, status, filePath }: UseTrackWaveformOptions) {
  const engineTrack = status.current_track;
  return {
    path: currentPlayingTrack?.path || engineTrack?.uri || filePath,
    trackId: currentPlayingTrack?.id ?? engineTrack?.track_id ?? null,
  };
}

export interface UseTrackWaveformOptions {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  source: PlayingSource;
  providerMeta: ProviderTrackMeta | null;
}

/** The FFT wave of the current track (analysed in Rust, cached in SQLite), and its detail for the DJ zoom. */
export function useTrackWaveform(options: UseTrackWaveformOptions) {
  const { status, source, providerMeta } = options;
  const [waves, setWaves] = useState<ReadonlyMap<string, Wave>>(new Map());
  const [failedRequest, setFailedRequest] = useState<string | null>(null);

  const { path, trackId } = playingFile(options);
  const key = `${path}|${trackId ?? ''}`;
  const wave = waves.get(key);

  const isCached = providerMeta?.is_cached;
  const hasWave = path !== '' && source !== 'radio' && !isStreamUri(path) && isCached !== false;
  // Remote provider audio finishes downloading while `is_loading` is true; wait so
  // the waveform extractor reads the cached local audio file cleanly instead of failing mid-download.
  const isDownloading = source === 'provider' && status.is_loading && !isCached;
  // A failed wave is asked for again once more is known about the file.
  const request = [key, status.is_loading, isCached, Boolean(status.duration_ms)].join('|');

  useLoad(
    hasWave && !wave && !isDownloading ? request : null,
    () => invoke<TrackWaveformData>('get_track_waveform', { path, trackId, sampleCount: WAVEFORM_BUCKETS }),
    ({ peaks, bands }) => {
      if (peaks.length === 0) {
        setFailedRequest(request);
        return;
      }
      const kept = [...waves].slice(-(MAX_KEPT_WAVES - 1));
      setWaves(new Map([...kept, [key, { peaks: peaks.map(barHeight), bands }]]));
    },
    () => setFailedRequest(request),
  );

  const { peaks, bands } = (hasWave && wave) || NO_WAVE;
  return {
    trackWaveformPeaks: peaks,
    trackWaveformBands: bands,
    // Only once the overview is in: that has waited for a download, and its decode brings the detail along.
    trackWaveformZoom: useWaveformDetail({ path: peaks.length > 0 ? path : null, trackId }),
    isWaveformLoading: hasWave && !wave && failedRequest !== request,
  };
}
