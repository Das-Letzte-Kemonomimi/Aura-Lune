import type { CatalogItem, SearchResults } from '../../types/integrations';

/** The list stops growing here: a playlist page renders twice as many rows without trouble. */
export const MAX_SEARCH_RESULTS = 500;

const itemKey = (item: CatalogItem) => `${item.kind}:${item.id}`;

/**
 * The shown results with the next page added. Pages of a service repeat items, so only those not
 * listed yet are taken. The list ends at its limit, and when the service points back at the page
 * that was just read.
 */
export function appendSearchPage(shown: SearchResults, page: SearchResults): SearchResults {
  const listed = new Set(shown.items.map(itemKey));
  const fresh = page.items.filter((item) => {
    const key = itemKey(item);
    if (listed.has(key)) return false;
    listed.add(key);
    return true;
  });
  const items = [...shown.items, ...fresh].slice(0, MAX_SEARCH_RESULTS);
  const cursor = page.next_cursor ?? null;
  const ended = items.length >= MAX_SEARCH_RESULTS || cursor === shown.next_cursor;
  return { ...shown, items, next_cursor: ended ? null : cursor };
}
