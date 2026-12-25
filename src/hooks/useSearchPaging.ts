import { useCallback, useRef, useState } from 'react';
import { querySearchProvider } from '../api/search';
import type { CatalogItemKind, SearchResults } from '../types/integrations';
import { appendSearchPage } from '../views/search/searchPagingModel';

/** Pages asked for in one go while a service only repeats what is already listed. */
const MAX_REQUESTS_PER_LOAD = 3;

/** Adds further pages to the search results on screen. */
export function useSearchPaging(
  results: SearchResults | null,
  setResults: (next: SearchResults) => void,
  isSearching: boolean,
  pageSize: number,
) {
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  /** Moves on with every new or cleared search, so that a page of an earlier one is dropped. */
  const searchSeqRef = useRef(0);
  const loadingRef = useRef(false);
  /** The kind the shown results were asked with: the chips may already say another. */
  const resultsKindRef = useRef<CatalogItemKind | null>(null);

  const resetPaging = useCallback(() => {
    searchSeqRef.current += 1;
    loadingRef.current = false;
    setIsLoadingMore(false);
    setLoadMoreFailed(false);
  }, []);

  const setResultsKind = useCallback((kind: CatalogItemKind | null) => {
    resultsKindRef.current = kind;
  }, []);

  const loadMoreResults = useCallback(async () => {
    if (!results?.next_cursor || loadingRef.current || isSearching) return;
    const seq = searchSeqRef.current;
    const kind = resultsKindRef.current;
    loadingRef.current = true;
    setIsLoadingMore(true);
    setLoadMoreFailed(false);
    let shown = results;
    try {
      for (let request = 0; request < MAX_REQUESTS_PER_LOAD; request++) {
        const page = await querySearchProvider(shown.provider_id, shown.query, kind, pageSize, shown.next_cursor);
        if (searchSeqRef.current !== seq) return;
        shown = appendSearchPage(shown, page);
        setResults(shown);
        if (shown.items.length > results.items.length || !shown.next_cursor) return;
      }
      // Nothing new in several pages: the service has no more to give.
      setResults({ ...shown, next_cursor: null });
    } catch {
      // No message: the load ran by itself. The end of the list offers to try again.
      if (searchSeqRef.current === seq) setLoadMoreFailed(true);
    } finally {
      if (searchSeqRef.current === seq) {
        loadingRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [results, setResults, isSearching, pageSize]);

  return { isLoadingMore, loadMoreFailed, loadMoreResults, resetPaging, setResultsKind };
}
