import { describe, expect, it } from 'vitest';
import { DEFAULT_WAVE_COLORS } from './waveformColors';
import {
  barLayoutFor,
  playedClipX,
  type WaveLayerSpec,
} from './waveformLayers';

const spec = (style: WaveLayerSpec['style'], peaks = 40): WaveLayerSpec => ({
  style,
  peaks: Array.from({ length: peaks }, (_, i) => (i * 7) % 100),
  bands: [],
  width: 400,
  height: 66,
  colors: DEFAULT_WAVE_COLORS,
});

/** Bars counted as played by the old per-bar rule: centre at or left of the playhead. */
function playedBarsByCentre(s: WaveLayerSpec, currentX: number): number {
  const { count, barWidth, step } = barLayoutFor(s);
  let played = 0;
  for (let i = 0; i < count; i++) if (i * step + barWidth / 2 <= currentX) played++;
  return played;
}

describe('playedClipX', () => {
  it.each(['smooth', 'overview'] as const)('%s: clips exactly at the playhead, clamped to the width', (style) => {
    expect(playedClipX(spec(style), 0)).toBe(0);
    expect(playedClipX(spec(style), 123.4)).toBe(123.4);
    expect(playedClipX(spec(style), 999)).toBe(400);
  });

  it.each(['bars', 'mirror'] as const)('%s: the clip shows exactly the bars whose centre passed the playhead', (style) => {
    const s = spec(style);
    const { barWidth, step } = barLayoutFor(s);
    for (let x = 0; x <= 400; x += 0.75) {
      const clip = playedClipX(s, x);
      const expected = playedBarsByCentre(s, x);
      // Bars fully left of the clip edge count as visible-played; the edge never cuts through a bar.
      let visible = 0;
      for (let i = 0; i * step < 400; i++) if (i * step + barWidth <= clip + 1e-9) visible++;
      expect(visible).toBe(expected);
    }
  });
});
