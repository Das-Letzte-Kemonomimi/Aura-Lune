import { describe, expect, it } from 'vitest';
import { currentSearchPage, scrollTargetAfter } from './searchNavModel';

const BROWSE = currentSearchPage({ collectionOpen: false, resultsShown: false, categoryId: null });
const RESULTS = currentSearchPage({ collectionOpen: false, resultsShown: true, categoryId: null });
const CATEGORY = currentSearchPage({ collectionOpen: false, resultsShown: false, categoryId: 'jpop' });
const PLAYLIST_IN_CATEGORY = currentSearchPage({ collectionOpen: true, resultsShown: false, categoryId: 'jpop' });
const ALBUM_FROM_RESULTS = currentSearchPage({ collectionOpen: true, resultsShown: true, categoryId: null });

describe('currentSearchPage', () => {
  it('puts browsing and results on the first level', () => {
    expect(BROWSE.depth).toBe(0);
    expect(RESULTS.depth).toBe(0);
    expect(BROWSE.key).not.toBe(RESULTS.key);
  });

  it('counts a playlist opened inside a category as two levels deep', () => {
    expect(CATEGORY.depth).toBe(1);
    expect(PLAYLIST_IN_CATEGORY.depth).toBe(2);
    expect(ALBUM_FROM_RESULTS.depth).toBe(1);
  });

  it('tells two categories apart', () => {
    const other = currentSearchPage({ collectionOpen: false, resultsShown: false, categoryId: 'chill' });
    expect(other.key).not.toBe(CATEGORY.key);
  });
});

describe('scrollTargetAfter', () => {
  it('starts a newly opened page at its top', () => {
    expect(scrollTargetAfter(RESULTS, ALBUM_FROM_RESULTS, [640])).toBe(0);
    expect(scrollTargetAfter(BROWSE, CATEGORY, [200])).toBe(0);
  });

  it('returns to where the page underneath was left', () => {
    expect(scrollTargetAfter(ALBUM_FROM_RESULTS, RESULTS, [640])).toBe(640);
    expect(scrollTargetAfter(PLAYLIST_IN_CATEGORY, CATEGORY, [200, 90])).toBe(90);
    expect(scrollTargetAfter(CATEGORY, BROWSE, [200, 90])).toBe(200);
  });

  it('goes to the top when nothing was remembered for the page', () => {
    expect(scrollTargetAfter(ALBUM_FROM_RESULTS, RESULTS, [])).toBe(0);
  });

  it('leaves the offset alone when the page stays or is replaced on its level', () => {
    expect(scrollTargetAfter(RESULTS, RESULTS, [640])).toBeNull();
    expect(scrollTargetAfter(BROWSE, RESULTS, [640])).toBeNull();
  });
});
