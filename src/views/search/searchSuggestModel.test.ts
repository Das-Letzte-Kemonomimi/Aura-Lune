import { describe, expect, it } from 'vitest';
import { suggestionRows } from './searchSuggestModel';

const texts = (rows: ReturnType<typeof suggestionRows>) => rows.map((row) => `${row.recent ? 'recent' : 'new'}:${row.text}`);

describe('suggestionRows', () => {
  it('offers the latest eight searches for an empty field, whatever was suggested before', () => {
    const recents = Array.from({ length: 12 }, (_, i) => `search ${i}`);

    const rows = suggestionRows('  ', recents, ['daft punk']);

    expect(rows).toHaveLength(8);
    expect(rows.every((row) => row.recent)).toBe(true);
    expect(rows[0].text).toBe('search 0');
  });

  it('puts up to three matching earlier searches first, ignoring accents and case', () => {
    const recents = ['Björk Jóga', 'bjork live', 'Army of Me', 'BJORK', 'björk remix', 'bjork hits'];

    const rows = suggestionRows('bjork', recents, ['bjork', 'Bjork Live', 'bjork debut']);

    // What is typed already is not offered back as an earlier search, and nothing appears twice.
    expect(texts(rows)).toEqual(['recent:Björk Jóga', 'recent:bjork live', 'recent:björk remix', 'new:bjork', 'new:bjork debut']);
  });

  it('never shows more than eight rows', () => {
    const suggestions = Array.from({ length: 10 }, (_, i) => `daft ${i}`);

    expect(suggestionRows('daft', ['daft punk'], suggestions)).toHaveLength(8);
  });
});
