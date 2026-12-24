import { describe, expect, it } from 'vitest';
import { getTranslations } from '../../i18n';
import { BITRATES, defaultBitrateFor, downloadFormats } from './downloadFormatModel';

describe('download format model', () => {
  it('starts every format with a quality it offers, or with the source quality', () => {
    for (const { id } of downloadFormats(getTranslations('en'))) {
      const choices = BITRATES[id]?.map((choice) => choice.id) ?? ['0'];
      expect(choices).toContain(defaultBitrateFor(id));
    }
  });
});
