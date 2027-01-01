import { useEffect, type RefObject } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';

/** How many seconds of the track the DJ wave shows at once, from the closest zoom to the whole track. */
export const WAVEFORM_ZOOMS = [8, 16, 32, 'full'] as const;
type WaveformZoom = (typeof WAVEFORM_ZOOMS)[number];

/** Shortest time between two zoom steps of the wheel (ms): a touchpad sends dozens of events per swipe. */
const WHEEL_ZOOM_PAUSE_MS = 180;

const parseZoom = (raw: string): WaveformZoom | undefined => WAVEFORM_ZOOMS.find((zoom) => String(zoom) === raw);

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
      const step = e.deltaY < 0 ? -1 : 1;
      setZoom((prev) => WAVEFORM_ZOOMS.at(Math.max(0, WAVEFORM_ZOOMS.indexOf(prev) + step)) ?? prev);
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [areaRef, enabled, setZoom]);
}
