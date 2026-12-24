// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { findBookmarkRange } from './bookmarkRange';

const bookmarks = (...names: string[]) => names.map((name, id) => ({ id, name }));
const names = (...input: string[]) => findBookmarkRange(bookmarks(...input))?.map((bookmark) => bookmark.name);

describe('findBookmarkRange', () => {
  it('takes the bookmarks named after a start and an end, in any order', () => {
    expect(names('Solo', 'Punkt B', 'Start')).toEqual(['Start', 'Punkt B']);
  });

  it('takes the first two when the names say nothing', () => {
    expect(names('Verse', 'Chorus', 'Bridge')).toEqual(['Verse', 'Chorus']);
  });

  it('finds nothing with fewer than two bookmarks', () => {
    expect(findBookmarkRange(bookmarks('Start'))).toBeNull();
  });
});
