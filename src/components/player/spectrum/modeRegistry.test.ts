// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { VISUALIZER_MODES, nextVisualizerMode, parseVisualizerMode, type VisualizerMode } from './modeRegistry';

describe('visualizer mode registry', () => {
  it('cycles through all modes and wraps around', () => {
    const seen: string[] = [];
    let m: VisualizerMode = VISUALIZER_MODES[0];
    for (let i = 0; i < VISUALIZER_MODES.length; i++) {
      seen.push(m);
      m = nextVisualizerMode(m);
    }
    expect(seen).toEqual([...VISUALIZER_MODES]);
    expect(m).toBe(VISUALIZER_MODES[0]);
  });

  it('parses saved ids: current ones stay, legacy ones migrate, others are rejected', () => {
    for (const m of VISUALIZER_MODES) expect(parseVisualizerMode(m)).toBe(m);
    expect(['anime_circle', 'circular', 'lissajous'].map(parseVisualizerMode)).toEqual(['synthwave', 'analyzer', 'stereo_split']);
    expect(parseVisualizerMode('bogus')).toBeUndefined();
    expect(parseVisualizerMode('toString')).toBeUndefined();
  });
});
