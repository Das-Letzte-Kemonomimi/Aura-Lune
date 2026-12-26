/** Which page of the Search tab is on screen, and how far it is from the first one. */
export interface SearchPage {
  /** Changes whenever another page takes over the tab. */
  key: string;
  /** 0 for browsing and results, one more for each page opened on top of them. */
  depth: number;
}

export interface SearchPageState {
  /** An album, artist or playlist is open or loading. */
  collectionOpen: boolean;
  /** Results are listed or a search is running. */
  resultsShown: boolean;
  /** Id of the open browse category, if any. */
  categoryId: string | null;
}

/** The page the Search tab shows for this state, in the order the view picks them. */
export function currentSearchPage({ collectionOpen, resultsShown, categoryId }: SearchPageState): SearchPage {
  // A category under results is never on screen, so it adds no level.
  const underneath = !resultsShown && categoryId ? 1 : 0;
  if (collectionOpen) return { key: 'collection', depth: underneath + 1 };
  if (resultsShown) return { key: 'results', depth: 0 };
  if (categoryId) return { key: `category:${categoryId}`, depth: 1 };
  return { key: 'browse', depth: 0 };
}

/**
 * Where the tab should scroll to after it changed from `prev` to `next`, or `null` to leave it.
 * A page opened on top starts at its top; going back returns to the offset that page was left at
 * (`offsets` by depth). Pages on the same level replace each other without a jump.
 */
export function scrollTargetAfter(prev: SearchPage, next: SearchPage, offsets: readonly number[]): number | null {
  if (prev.key === next.key) return null;
  if (next.depth > prev.depth) return 0;
  if (next.depth < prev.depth) return offsets[next.depth] ?? 0;
  return null;
}
