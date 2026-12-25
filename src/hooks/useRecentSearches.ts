import { useCallback, useMemo } from 'react';
import { usePersistedState } from './usePersistedState';

/** How many searches are remembered, newest first. */
const MAX_RECENT = 20;

function parseRecent(raw: string): string[] | undefined {
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value)) return undefined;
  return value.filter((text): text is string => typeof text === 'string' && text.trim() !== '').slice(0, MAX_RECENT);
}

/** The searches made before, for every source. They stay on this computer and are not in backups. */
export function useRecentSearches() {
  const [recentSearches, setRecentSearches] = usePersistedState<string[]>('auralune_recent_searches', [], {
    parse: parseRecent,
    serialize: JSON.stringify,
  });

  const addRecentSearch = useCallback(
    (query: string) => {
      const lower = query.toLowerCase();
      setRecentSearches((previous) =>
        [query, ...previous.filter((text) => text.toLowerCase() !== lower)].slice(0, MAX_RECENT),
      );
    },
    [setRecentSearches],
  );

  const clearRecentSearches = useCallback(() => setRecentSearches([]), [setRecentSearches]);

  return useMemo(
    () => ({ recentSearches, addRecentSearch, clearRecentSearches }),
    [addRecentSearch, clearRecentSearches, recentSearches],
  );
}
