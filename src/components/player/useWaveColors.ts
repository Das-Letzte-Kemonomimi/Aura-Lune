import { useLayoutEffect, type RefObject } from 'react';
import { DEFAULT_WAVE_COLORS, resolveWaveColors, type WaveColors } from './waveformColors';

export interface WavePaint {
  colors: WaveColors;
  /** Changes with the colours, so cached drawings are made again. */
  key: string;
}

export const DEFAULT_WAVE_PAINT: WavePaint = { colors: DEFAULT_WAVE_COLORS, key: '' };

/**
 * Keeps `paintRef` on the colours of the active theme and calls `onChange` when they may have changed:
 * on new props, and when the theme engine rewrites the root variables (one batched callback per theme
 * switch). They are never resolved per frame.
 */
export function useWaveColors(
  paintRef: RefObject<WavePaint>,
  start: string | undefined,
  end: string | undefined,
  unplayed: string | undefined,
  onChange: () => void,
): void {
  useLayoutEffect(() => {
    const resolve = () => {
      const colors = resolveWaveColors(start, end, unplayed);
      const key = JSON.stringify(colors);
      // The same object for the same colours: the tiles of the DJ wave compare it.
      if (key !== paintRef.current.key) paintRef.current = { colors, key };
      onChange();
    };
    resolve();
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(resolve);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [paintRef, start, end, unplayed, onChange]);
}
