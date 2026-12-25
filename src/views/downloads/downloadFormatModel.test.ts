import { describe, expect, it } from 'vitest';
import { getTranslations } from '../../i18n';
import { BITRATES, defaultBitrateFor, downloadFormats, formatQualityNote } from './downloadFormatModel';

const loc = getTranslations('en');

describe('download format model', () => {
  it('starts every format with a quality it offers, or with the source quality', () => {
    for (const { id } of downloadFormats(getTranslations('en'))) {
      const choices = BITRATES[id]?.map((choice) => choice.id) ?? ['0'];
      expect(choices).toContain(defaultBitrateFor(id));
    }
  });

  it('says nothing about Original, which saves the audio as the site sends it', () => {
    expect(formatQualityNote(loc, 'original')).toBeNull();
  });

  it('warns that a lossless format only makes the file bigger', () => {
    expect(formatQualityNote(loc, 'flac')).toBe(
      'FLAC cannot add quality. Sites send compressed audio, so the file gets several times bigger and sounds the same as Original.',
    );
    expect(formatQualityNote(loc, 'wav')).toContain('WAV cannot add quality');
  });

  it('warns that another lossy format compresses the audio a second time', () => {
    for (const format of ['mp3', 'm4a', 'ogg', 'opus']) {
      expect(formatQualityNote(loc, format)).toContain('compresses the audio a second time');
    }
    expect(formatQualityNote(loc, 'mp3')).toContain('already sends MP3');
  });
});
