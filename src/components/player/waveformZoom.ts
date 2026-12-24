import { useEffect, type RefObject } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';

/** How many seconds of the track the DJ wave shows at once, from the closest zoom to the whole track. */
export const WAVEFORM_ZOOMS = [8, 16, 32, 'full'] as const;
export type WaveformZoom = (typeof WAVEFORM_ZOOMS)[number];

/** Shortest time between two zoom steps of the wheel (ms): a touchpad sends dozens of events per swipe. */
const WHEEL_ZOOM_PAUSE_MS = 180;

const parseZoom = (raw: string): WaveformZoom | undefined => WAVEFORM_ZOOMS.find((zoom) => String(zoom) === raw);

/** The next zoom in this direction, or null at the end of the scale. */
export function nextZoom(zoom: WaveformZoom, direction: 'in' | 'out'): WaveformZoom | null {
  return WAVEFORM_ZOOMS[WAVEFORM_ZOOMS.indexOf(zoom) + (direction === 'in' ? -1 : 1)] ?? null;
}

/** The zoom of the DJ wave, shared by the player and Full Screen. */
export function useWaveformZoom() {
  return usePersistedState<WaveformZoom>('auralune_waveform_zoom', 16, { parse: parseZoom });
}

/** Ctrl+wheel over `areaRef` zooms; the plain wheel keeps scrolling the page. */
export function useWheelZoom(
  areaRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  setZoom: ReturnType<typeof useWaveformZoom>[1],
) {
  useEffect(() => {
    const area = areaRef.current;
    if (!area || !enabled) return;
    let lastStep = -Infinity;
    // Native listener: React's onWheel is passive, so it could not stop the page from zooming.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      if (e.timeStamp - lastStep < WHEEL_ZOOM_PAUSE_MS) return;
      lastStep = e.timeStamp;
      setZoom((prev) => nextZoom(prev, e.deltaY < 0 ? 'in' : 'out') ?? prev);
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [areaRef, enabled, setZoom]);
}
