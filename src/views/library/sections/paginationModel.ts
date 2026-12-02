/** Rows-per-page choices of the track table. */
export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 500] as const;
export const DEFAULT_PAGE_SIZE = 100;

/** Validator for the persisted page size: only a listed choice is accepted. */
export const parsePageSize = (raw: string): number | undefined => {
  const n = Number(raw);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n) ? n : undefined;
};

export const pageCount = (total: number, pageSize: number): number => Math.max(1, Math.ceil(total / pageSize));

/** Keeps `page` (1-based) inside the pages that exist for `total` items. */
export const clampPage = (page: number, total: number, pageSize: number): number =>
  Math.min(Math.max(1, page), pageCount(total, pageSize));

/** Item range `[start, end)` of a page. */
export function pageRange(page: number, total: number, pageSize: number): { start: number; end: number } {
  const start = (clampPage(page, total, pageSize) - 1) * pageSize;
  return { start, end: Math.min(start + pageSize, total) };
}

/** The 1-based page that holds the item at `index`. */
export const pageOfIndex = (index: number, pageSize: number): number => Math.floor(index / pageSize) + 1;

export interface PageWindowOptions {
  /** Pages always shown at each end. */
  boundary?: number;
  /** Pages shown on each side of the current one. */
  siblings?: number;
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

/**
 * Page buttons to show, with `'gap'` where pages are skipped. Short lists show every page. Longer
 * ones always show `boundary * 2 + siblings * 2 + 3` slots (11 by default), so the bar keeps its
 * width while paging: `1 2 3 4 5 6 7 … 10 11 12`, `1 2 3 … 7 8 9 … 28 29 30`. A gap of a single
 * page shows that page instead of `…`.
 */
export function pageWindow(page: number, count: number, { boundary = 3, siblings = 1 }: PageWindowOptions = {}): (number | 'gap')[] {
  if (count <= boundary * 2 + siblings * 2 + 3) return range(1, count);

  const endStart = count - boundary + 1;
  // Slide the sibling block so the window stays the same length at either end.
  const siblingsStart = Math.max(Math.min(page - siblings, count - boundary - siblings * 2 - 1), boundary + 2);
  const siblingsEnd = Math.min(Math.max(page + siblings, boundary + siblings * 2 + 2), count - boundary - 1);

  return [
    ...range(1, boundary),
    siblingsStart > boundary + 2 ? 'gap' : boundary + 1,
    ...range(siblingsStart, siblingsEnd),
    siblingsEnd < count - boundary - 1 ? 'gap' : count - boundary,
    ...range(endStart, count),
  ];
}
