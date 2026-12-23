import { useEffect, useState } from 'react';
import { invoke } from '../api/ipc';
import { NO_ZOOM_DATA, parseWaveformDetail, type WaveformZoomData } from '../components/player/waveformDetail';
import { useWaveformStyle } from '../components/player/waveformStyle';
import { useWaveformZoom } from '../components/player/waveformZoom';
import type { TrackChordsData } from '../types/analysis';

export interface UseWaveformDetailOptions {
  /** The file, or null while there is nothing to load (no track, a radio stream, the overview not ready yet). */
  path: string | null;
  trackId: number | null;
}

const LOADING: WaveformZoomData = { ...NO_ZOOM_DATA, isLoading: true };

/**
 * The full-resolution waveform and the analysed beats of the playing track. They are loaded only while
 * the DJ wave is selected and zoomed in, because the first request for a track usually decodes the whole file.
 */
export function useWaveformDetail({ path, trackId }: UseWaveformDetailOptions): WaveformZoomData {
  const [style] = useWaveformStyle();
  const [zoom] = useWaveformZoom();
  const key = style === 'scrolling' && zoom !== 'full' && path ? `${path}|${trackId ?? ''}` : null;
  const [loaded, setLoaded] = useState<{ key: string; data: WaveformZoomData } | null>(null);

  useEffect(() => {
    if (key === null || path === null) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    const update = (change: Partial<WaveformZoomData>) => {
      if (cancelled) return;
      setLoaded((prev) => ({ key, data: { ...(prev?.key === key ? prev.data : LOADING), ...change } }));
    };

    invoke<ArrayBuffer>('get_track_waveform_detail', { path, trackId })
      .then((buffer) => update({ detail: parseWaveformDetail(buffer), isLoading: false }))
      // The overview still works; the zoomed wave shows a plain line.
      .catch(() => update({ detail: null, isLoading: false }));
    if (trackId !== null) {
      invoke<TrackChordsData | null>('get_cached_chords', { trackId })
        .then((chords) => update({ beats: chords?.beat_grid ?? [] }))
        .catch(() => {
          // Without beats the wave shows time ticks.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [key, path, trackId]);

  if (key === null) return NO_ZOOM_DATA;
  // The render right after a track change still holds the previous track's data.
  return loaded?.key === key ? loaded.data : LOADING;
}
