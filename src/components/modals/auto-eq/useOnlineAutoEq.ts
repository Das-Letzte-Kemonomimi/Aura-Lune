import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type {
  AutoEqCatalogEntry,
  AutoEqCatalogPage,
  AutoEqCatalogStatus,
  AutoEqRemoteProfile,
} from '../../../types/autoeq';
import type { AutoEqBands, AutoEqProfile } from '../../../utils/autoEqDatabase';
import { ALL, type AutoEqFilters } from './autoEqModel';

/** Rows requested per page of the online list. */
export const ONLINE_PAGE_SIZE = 60;
/** Wait after the last keystroke before the catalog is searched. */
const SEARCH_DEBOUNCE_MS = 180;

/** Stable id of an online entry (unique across sources, rigs and forms). */
export const onlineEntryId = (entry: AutoEqCatalogEntry) =>
  `online|${entry.source}|${entry.rig}|${entry.form}|${entry.name}`;

export interface OnlineCatalog {
  /** Null until the first status answer arrives. */
  status: AutoEqCatalogStatus | null;
  /** Downloading the index. */
  refreshing: boolean;
  /** Last failure (offline, bad answer) of a status, refresh or search call. */
  error: string | null;
  refresh: () => Promise<void>;
  entries: AutoEqCatalogEntry[];
  total: number;
  loadingList: boolean;
  hasMore: boolean;
  loadMore: () => void;
}

/**
 * The downloaded online catalog: its status, an explicit download, and a paged search that
 * follows `filters`. Nothing is fetched until `enabled`, and the index only on `refresh()`.
 */
export function useOnlineAutoEq(enabled: boolean, filters: AutoEqFilters): OnlineCatalog {
  const [status, setStatus] = useState<AutoEqCatalogStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<AutoEqCatalogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  // Bumped by every search so an answer for an older query is ignored.
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    invoke<AutoEqCatalogStatus>('autoeq_catalog_status')
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      setStatus(await invoke<AutoEqCatalogStatus>('autoeq_refresh_catalog'));
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  }, []);

  const search = useCallback(
    async (offset: number) => {
      const seq = ++searchSeq.current;
      setLoadingList(true);
      try {
        const page = await invoke<AutoEqCatalogPage>('autoeq_search_catalog', {
          query: filters.query,
          form: filters.form === ALL ? null : filters.form,
          source: filters.source === ALL ? null : filters.source,
          offset,
          limit: ONLINE_PAGE_SIZE,
        });
        if (seq !== searchSeq.current) return;
        setEntries((previous) => (offset === 0 ? page.items : [...previous, ...page.items]));
        setTotal(page.total);
        setError(null);
      } catch (e: unknown) {
        if (seq === searchSeq.current) setError(errorMessage(e));
      } finally {
        if (seq === searchSeq.current) setLoadingList(false);
      }
    },
    [filters.query, filters.form, filters.source],
  );

  const fetchedAt = status?.fetched_at_secs ?? null;
  const cached = status?.cached ?? false;
  useEffect(() => {
    if (!enabled || !cached) return;
    const timer = setTimeout(() => void search(0), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // A new download (fetchedAt) must refresh the list too.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, cached, fetchedAt, search]);

  const loadMore = useCallback(() => {
    if (!loadingList) void search(entries.length);
  }, [loadingList, search, entries.length]);

  return {
    status,
    refreshing,
    error,
    refresh,
    entries,
    total,
    loadingList,
    hasMore: entries.length < total,
    loadMore,
  };
}

export type OnlineProfileState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; profile: AutoEqProfile };

/** Downloads (or reads from the cache) the 10-band profile of the selected online entry. */
export function useOnlineProfile(entry: AutoEqCatalogEntry | null): OnlineProfileState {
  const [state, setState] = useState<OnlineProfileState>({ status: 'idle' });
  const seen = useRef(new Map<string, AutoEqProfile>());

  const id = entry ? onlineEntryId(entry) : null;
  useEffect(() => {
    if (!entry || !id) {
      setState({ status: 'idle' });
      return;
    }
    const known = seen.current.get(id);
    if (known) {
      setState({ status: 'ready', profile: known });
      return;
    }

    let cancelled = false;
    setState({ status: 'loading' });
    invoke<AutoEqRemoteProfile>('autoeq_fetch_profile', {
      source: entry.source,
      rig: entry.rig,
      form: entry.form,
      name: entry.name,
    })
      .then((remote) => {
        if (cancelled) return;
        const profile: AutoEqProfile = {
          id,
          name: entry.name,
          source: entry.source,
          rig: entry.rig,
          form: entry.form,
          bands: remote.bands as AutoEqBands,
          preampDb: Math.min(0, remote.preamp_db),
          origin: 'online',
        };
        seen.current.set(id, profile);
        setState({ status: 'ready', profile });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ status: 'error', message: errorMessage(e) });
      });
    return () => {
      cancelled = true;
    };
    // `entry` is identified by `id`; a new object with the same id must not refetch.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return state;
}
