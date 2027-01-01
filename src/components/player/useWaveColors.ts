import { useLayoutEffect, type RefObject } from 'react';
import { resolveWaveColors, type WaveColors } from './waveformColors';

/**
 * Keeps `colorsRef` on the colours of the active theme and calls `onChange` when they may have changed:
 * at the start, and when the theme engine rewrites the root variables (one batched callback per theme
 * switch). They are never resolved per frame.
 */
export function useWaveColors(colorsRef: RefObject<WaveColors>, onChange: () => void): void {
  useLayoutEffect(() => {
    const resolve = () => {
      const colors = resolveWaveColors();
      // The same object for the same colours: cached drawings compare it.
      if (JSON.stringify(colors) !== JSON.stringify(colorsRef.current)) colorsRef.current = colors;
      onChange();
    };
    resolve();
    const observer = new MutationObserver(resolve);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [colorsRef, onChange]);
}
