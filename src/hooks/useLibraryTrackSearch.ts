import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { LibraryTrackPage, TrackRecord } from '../types/library';

const PAGE_SIZE = 200;
const SEARCH_DEBOUNCE_MS = 150;

interface SearchResults {
  search: string;
  tracks: TrackRecord[];
  total: number;
  /** The last page that was loaded. */
  page: number;
}

/** Library tracks matching `search` (all of them when it is empty), loaded page by page. */
export function useLibraryTrackSearch(search: string, enabled: boolean) {
  const [results, setResults] = useState<SearchResults | null>(null);
  const [request, setRequest] = useState({ search: '', page: 1 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wanted = search.trim();
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(
      () => setRequest((prev) => (prev.search === wanted ? prev : { search: wanted, page: 1 })),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [enabled, wanted]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    invoke<LibraryTrackPage | undefined>('query_library_tracks', {
      query: {
        search: request.search || null,
        sort_field: 'default',
        sort_order: 'asc',
        page: request.page,
        page_size: PAGE_SIZE,
        skip_summary: true,
      },
    })
      .then((res) => {
        if (cancelled) return;
        const rows = res?.tracks ?? [];
        setResults((prev) => ({
          search: request.search,
          page: request.page,
          total: res?.total ?? 0,
          tracks: request.page > 1 && prev?.search === request.search ? [...prev.tracks, ...rows] : rows,
        }));
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, request]);

  const loaded = results?.page ?? 0;
  const hasMore = results !== null && error === null && loaded * PAGE_SIZE < results.total;
  const loadMore = useCallback(() => {
    if (loading || !hasMore) return;
    setRequest((prev) => (prev.page === loaded ? { ...prev, page: loaded + 1 } : prev));
  }, [hasMore, loaded, loading]);

  return { tracks: results?.tracks ?? null, loading, error, hasMore, loadMore };
}
