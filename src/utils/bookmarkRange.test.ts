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

  it('ends at the first bookmark after a named start', () => {
    expect(names('Verse', 'Start', 'Solo', 'Outro')).toEqual(['Start', 'Solo']);
  });

  it('takes the first two when nothing follows the named start', () => {
    expect(names('Intro', 'Start')).toEqual(['Intro', 'Start']);
    expect(names('Intro', 'Verse', 'Start')).toEqual(['Intro', 'Verse']);
  });

  it('finds nothing with fewer than two bookmarks', () => {
    expect(findBookmarkRange(bookmarks('Start'))).toBeNull();
  });
});
