import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { LibraryTrackPage, TrackRecord } from '../types/library';
import { useLoad } from './useLoad';
import { useStableCallback } from './useStableCallback';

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
  /** The last request that was answered, and its error. */
  const [answered, setAnswered] = useState<{ request: object; error: string | null } | null>(null);

  const wanted = search.trim();
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(
      () => setRequest((prev) => (prev.search === wanted ? prev : { search: wanted, page: 1 })),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [enabled, wanted]);

  useLoad(
    enabled ? `${request.page}|${request.search}` : null,
    () =>
      invoke<LibraryTrackPage>('query_library_tracks', {
        query: {
          search: request.search || null,
          sort_field: 'default',
          sort_order: 'asc',
          page: request.page,
          page_size: PAGE_SIZE,
          skip_summary: true,
        },
      }),
    ({ tracks: rows, total }) => {
      setAnswered({ request, error: null });
      setResults((prev) => {
        // The last page is read again when the search is shown again: it takes its own place then.
        const before = prev?.search === request.search ? prev.tracks.slice(0, (request.page - 1) * PAGE_SIZE) : [];
        return { ...request, total, tracks: [...before, ...rows] };
      });
    },
    (e) => setAnswered({ request, error: errorMessage(e) }),
  );

  const loading = enabled && answered?.request !== request;
  const error = loading ? null : (answered?.error ?? null);
  const hasMore = results !== null && error === null && results.page * PAGE_SIZE < results.total;
  const loadMore = useStableCallback(() => {
    if (loading || !hasMore) return;
    setRequest((prev) => (prev.page === results.page ? { ...prev, page: results.page + 1 } : prev));
  });

  return { tracks: results?.tracks ?? null, loading, error, hasMore, loadMore };
}
