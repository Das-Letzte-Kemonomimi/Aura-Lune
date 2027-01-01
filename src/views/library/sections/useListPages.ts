import { useCallback, useRef, useState } from 'react';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { clampPage, pageRange, parsePageSize } from './paginationModel';

const DEFAULT_PAGE_SIZE = 50;

/**
 * Pages of a card list that is held in memory, so a large library never mounts thousands of nodes.
 * The list goes back to its first page whenever `listKey`, its length or the page size changes.
 */
export function useListPages(storageKey: string, listKey: string, total: number) {
  const [pageSize, setPageSize] = usePersistedState(storageKey, DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const key = `${listKey}|${total}|${pageSize}`;
  const [chosen, setChosen] = useState({ key, page: 1 });
  const page = clampPage(chosen.key === key ? chosen.page : 1, total, pageSize);
  const topRef = useRef<HTMLDivElement>(null);

  const setPage = useCallback((next: number) => setChosen({ key, page: next }), [key]);
  const goToPage = useCallback(
    (next: number) => {
      setPage(next);
      topRef.current?.scrollIntoView({ block: 'start' });
    },
    [setPage],
  );

  return {
    ...pageRange(page, total, pageSize),
    topRef,
    setPage,
    pagination: { page, pageSize, total, onPageChange: goToPage, onPageSizeChange: setPageSize },
  };
}
