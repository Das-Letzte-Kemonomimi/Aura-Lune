// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EqualizerPreset } from '../types/equalizer';
import { groupEqPresets } from './eqPresetGroups';

const preset = (id: string, category: EqualizerPreset['category']): EqualizerPreset => ({
  id,
  name: id,
  category,
  bands: Array(10).fill(0),
});

describe('groupEqPresets', () => {
  it('orders sections basic, genre, voice, headphone, autoeq and keeps the preset order inside one', () => {
    const groups = groupEqPresets([
      preset('rock', 'genre'),
      preset('autoeq:HD 600', 'autoeq'),
      preset('flat', 'basic'),
      preset('warm-tamer', 'headphone'),
      preset('pop', 'genre'),
      preset('vocal-boost', 'voice'),
    ]);
    expect(groups.map((g) => g.category)).toEqual(['basic', 'genre', 'voice', 'headphone', 'autoeq']);
    expect(groups[1].presets.map((p) => p.id)).toEqual(['rock', 'pop']);
  });

  it('leaves out categories without presets', () => {
    const groups = groupEqPresets([preset('flat', 'basic')]);
    expect(groups.map((g) => g.category)).toEqual(['basic']);
  });

  it('puts a preset with an unknown category into basic instead of dropping it', () => {
    const odd = { ...preset('mystery', 'basic'), category: 'future-group' } as unknown as EqualizerPreset;
    const groups = groupEqPresets([preset('flat', 'basic'), odd]);
    expect(groups).toHaveLength(1);
    expect(groups[0].presets.map((p) => p.id)).toEqual(['flat', 'mystery']);
  });

  it('returns no sections for an empty list', () => {
    expect(groupEqPresets([])).toEqual([]);
  });
});
