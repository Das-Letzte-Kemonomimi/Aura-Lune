// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  LEGACY_MODE_MAP,
  VISUALIZER_MODES,
  isVisualizerMode,
  nextVisualizerMode,
  parseVisualizerMode,
  type VisualizerMode,
} from './modeRegistry';

describe('visualizer mode registry', () => {
  it('recognises every registered mode and nothing else', () => {
    for (const m of VISUALIZER_MODES) expect(isVisualizerMode(m)).toBe(true);
    expect(new Set(VISUALIZER_MODES).size).toBe(VISUALIZER_MODES.length);
    expect(isVisualizerMode('nope')).toBe(false);
    expect(isVisualizerMode(null)).toBe(false);
    expect(isVisualizerMode(3)).toBe(false);
  });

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

  it('keeps the strip modes in their cycle order', () => {
    expect(VISUALIZER_MODES).toEqual([
      'bars',
      'analyzer',
      'fire_analyzer',
      'particles',
      'retro_bars',
      'led_matrix',
      'mirrored',
      'stereo_split',
      'peak_meter',
      'wave',
      'glow_line',
      'oscilloscope',
      'ridgeline',
      'spectrogram',
      'synthwave',
      'aqua_bars',
      'feedback_warp',
      'plasma',
      'starfield',
    ]);
  });

  it('parses saved ids: current ones stay, legacy ones migrate, others are rejected', () => {
    for (const m of VISUALIZER_MODES) expect(parseVisualizerMode(m)).toBe(m);
    for (const [legacy, target] of Object.entries(LEGACY_MODE_MAP)) {
      expect(isVisualizerMode(target)).toBe(true);
      expect(parseVisualizerMode(legacy)).toBe(target);
    }
    expect(parseVisualizerMode('bogus')).toBeUndefined();
    expect(parseVisualizerMode('toString')).toBeUndefined();
  });
});
