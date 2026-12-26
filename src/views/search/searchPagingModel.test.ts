import { describe, expect, it } from 'vitest';
import type { CatalogItem, CatalogItemKind, SearchResults } from '../../types/integrations';
import { appendSearchPage, MAX_SEARCH_RESULTS } from './searchPagingModel';

function item(id: string, kind: CatalogItemKind = 'track'): CatalogItem {
  return {
    id,
    provider_id: 'youtube',
    kind,
    title: id,
    subtitle: null,
    album: null,
    duration_ms: null,
    cover_url: null,
    explicit: false,
    browse_params: null,
  };
}

function results(ids: string[], nextCursor: string | null): SearchResults {
  return { provider_id: 'youtube', query: 'q', items: ids.map((id) => item(id)), next_cursor: nextCursor };
}

const idsOf = (shown: SearchResults) => shown.items.map((i) => i.id);

describe('appendSearchPage', () => {
  it('adds only the items that are not listed yet, and takes the new cursor', () => {
    // Live pages repeat rows of earlier pages, and a page can repeat one of its own.
    const merged = appendSearchPage(results(['a', 'b'], 't1'), results(['b', 'c', 'c', 'a', 'd'], 't2'));

    expect(idsOf(merged)).toEqual(['a', 'b', 'c', 'd']);
    expect(merged.next_cursor).toBe('t2');
  });

  it('tells apart items of two kinds that share an id', () => {
    const page = { ...results([], null), items: [item('a', 'album')] };

    expect(appendSearchPage(results(['a'], 't1'), page).items).toHaveLength(2);
  });

  it('keeps the cursor after a page with nothing new', () => {
    const merged = appendSearchPage(results(['a'], 't1'), results(['a'], 't2'));

    expect(idsOf(merged)).toEqual(['a']);
    expect(merged.next_cursor).toBe('t2');
  });

  it.each([
    ['no cursor', null],
    ['a missing cursor', undefined],
    ['the cursor that was just used', 't1'],
  ])('ends the list on %s', (_, cursor) => {
    const page = { ...results(['b'], null), next_cursor: cursor };
    const merged = appendSearchPage(results(['a'], 't1'), page);

    expect(idsOf(merged)).toEqual(['a', 'b']);
    expect(merged.next_cursor).toBeNull();
  });

  it('stops at the largest list', () => {
    const shown = results(Array.from({ length: MAX_SEARCH_RESULTS - 1 }, (_, n) => `s${n}`), 't1');
    const merged = appendSearchPage(shown, results(['x', 'y'], 't2'));

    expect(merged.items).toHaveLength(MAX_SEARCH_RESULTS);
    expect(merged.next_cursor).toBeNull();
  });
});
