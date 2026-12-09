import type { EqualizerPreset } from '../types/equalizer';

/** Order of the gallery sections. */
export const EQ_PRESET_CATEGORY_ORDER = ['basic', 'genre', 'voice', 'headphone', 'autoeq'] as const;

export type EqPresetCategoryKey = (typeof EQ_PRESET_CATEGORY_ORDER)[number];

export interface EqPresetGroup {
  category: EqPresetCategoryKey;
  presets: EqualizerPreset[];
}

const isKnownCategory = (value: string): value is EqPresetCategoryKey =>
  (EQ_PRESET_CATEGORY_ORDER as readonly string[]).includes(value);

/**
 * Splits presets into gallery sections in the fixed category order. The preset order inside a
 * section is kept, a category without presets is left out, and a preset with a category this
 * build does not know (a newer backend) lands in `basic` instead of vanishing.
 */
export function groupEqPresets(presets: readonly EqualizerPreset[]): EqPresetGroup[] {
  const sectionOf = (preset: EqualizerPreset): EqPresetCategoryKey =>
    isKnownCategory(preset.category) ? preset.category : 'basic';
  return EQ_PRESET_CATEGORY_ORDER.map((category) => ({
    category,
    presets: presets.filter((preset) => sectionOf(preset) === category),
  })).filter((group) => group.presets.length > 0);
}
