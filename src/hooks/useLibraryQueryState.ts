import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  AlbumRecord,
  AlbumWithStatsRecord,
  LibrarySummary,
  LibraryTrackPage,
  LibraryTrackQuery,
  TrackGroupBy,
  TrackRecord,
} from '../types/library';
import type { Translations } from '../i18n';
import { NO_TRACK_FILTERS, trackFilterQuery, type TrackFilters } from '../views/library/sections/libraryFilterModel';
import { DEFAULT_PAGE_SIZE, parsePageSize } from '../views/library/sections/paginationModel';
import { LIBRARY_SORT_FIELDS, defaultSortOrder, type LibrarySortField } from '../views/library/sections/trackModel';
import type {
  AlbumCoverFilter,
  AlbumGridSize,
  AlbumSortField,
  AlbumViewMode,
  LibraryFormatFilter,
  SmartPlaylistFilter,
} from './libraryListTypes';
import { listAlbums } from './localAlbumListModel';
import { useLibraryArtists } from './useLibraryArtists';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';
import { savedSmartFilter, useSmartPlaylists } from './useSmartPlaylists';

/** Page size for reading a whole filtered list; the backend allows no larger page. */
const FULL_LIST_PAGE_SIZE = 5000;

const parseAlbumViewMode = (raw: string): AlbumViewMode | undefined =>
  raw === 'grid' || raw === 'list' ? raw : undefined;
const parseLibrarySortField = parseOneOf(LIBRARY_SORT_FIELDS);
const parseSortOrder = parseOneOf(['asc', 'desc'] as const);
const parseGroupBy = parseOneOf(['none', 'album', 'artist', 'year'] as const);
const parseAlbumGridSize = (raw: string): AlbumGridSize | undefined =>
  raw === 'compact' || raw === 'medium' || raw === 'large' ? raw : undefined;

export interface UseLibraryQueryStateOptions {
  albums: Array<AlbumRecord | AlbumWithStatsRecord>;
  setTrackPage: React.Dispatch<React.SetStateAction<LibraryTrackPage | null>>;
  setLibrarySummary: React.Dispatch<React.SetStateAction<LibrarySummary>>;
  libraryVersion: number;
  /** False while another tab is open: nothing is filtered or queried then. */
  isLibraryActive: boolean;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

interface ListFacts {
  listKey: string;
  total: number;
  facts: Pick<LibraryTrackPage, 'library_total' | 'library_duration_ms' | 'letter_offsets'>;
}

/** What the library lists: search, filters, order and page, and the tracks and albums they give. */
export function useLibraryQueryState({
  albums,
  setTrackPage,
  setLibrarySummary,
  libraryVersion,
  isLibraryActive,
  showMessage,
  loc,
}: UseLibraryQueryStateOptions) {
  const [trackPageSize, setTrackPageSize] = usePersistedState('auralune_library_page_size', DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const querySeqRef = useRef<number>(0);
  const [librarySubView, setLibrarySubView] = useState<'tracks' | 'albums' | 'artists'>('tracks');
  const [selectedArtistName, setSelectedArtistName] = useState<string | null>(null);
  const librarySearchInputRef = useRef<HTMLInputElement>(null);

  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFormatFilter, setLibraryFormatFilter] = useState<LibraryFormatFilter>('all');
  const [isFacetsFilterEnabled, setIsFacetsFilterEnabled] = useState<boolean>(false);
  const [facetSelectedArtist, setFacetSelectedArtist] = useState<string | null>(null);
  const [facetSelectedComposer, setFacetSelectedComposer] = useState<string | null>(null);
  const [facetSelectedAlbumId, setFacetSelectedAlbumId] = useState<number | null>(null);
  const [facetSelectedFormat, setFacetSelectedFormat] = useState<string | null>(null);
  const [trackFilters, setTrackFilters] = useState<TrackFilters>(NO_TRACK_FILTERS);
  const updateTrackFilters = useCallback(
    (patch: Partial<TrackFilters>) => setTrackFilters((prev) => ({ ...prev, ...patch })),
    [],
  );
  const [groupBy, setGroupBy] = usePersistedState<TrackGroupBy | 'none'>('auralune_library_group_by', 'none', { parse: parseGroupBy });
  const [smartPlaylistFilter, setSmartPlaylistFilter] = useState<SmartPlaylistFilter>('all');
  const [hideDuplicates, setHideDuplicates] = usePersistedState('auralune_hide_duplicates', false, { parse: parseBoolean });
  const clearTrackFilters = useCallback(() => {
    setLibraryFormatFilter('all');
    setFacetSelectedArtist(null);
    setFacetSelectedComposer(null);
    setFacetSelectedAlbumId(null);
    setFacetSelectedFormat(null);
    setTrackFilters(NO_TRACK_FILTERS);
    setHideDuplicates(false);
  }, [setHideDuplicates]);

  const [sortField, setSortField] = usePersistedState<LibrarySortField>('auralune_library_sort_field', 'default', { parse: parseLibrarySortField });
  const [sortOrder, setSortOrder] = usePersistedState<'asc' | 'desc'>('auralune_library_sort_order', 'asc', { parse: parseSortOrder });
  const [albumSortField, setAlbumSortField] = useState<AlbumSortField>('title');
  const [albumSortOrder, setAlbumSortOrder] = useState<'asc' | 'desc'>('asc');
  const [albumViewMode, setAlbumViewMode] = usePersistedState<AlbumViewMode>('auralune_album_view_mode', 'grid', { parse: parseAlbumViewMode });
  const [albumGridSize, setAlbumGridSize] = usePersistedState<AlbumGridSize>('auralune_album_grid_size', 'medium', { parse: parseAlbumGridSize });
  const [albumCoverFilter, setAlbumCoverFilter] = useState<AlbumCoverFilter>('all');

  const handleSort = useCallback((field: LibrarySortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(defaultSortOrder(field));
    }
  }, [setSortField, setSortOrder, sortField]);

  // A saved smart playlist opens in its own order, so any table sort is cleared.
  const selectSmartPlaylist = useCallback((id: number | null) => {
    if (id === null) {
      setSmartPlaylistFilter('all');
      return;
    }
    setSmartPlaylistFilter(savedSmartFilter(id));
    setSortField('default');
    setSortOrder('asc');
  }, [setSortField, setSortOrder]);
  const smartPlaylists = useSmartPlaylists({
    filter: smartPlaylistFilter,
    onSelect: selectSmartPlaylist,
    showMessage,
    loc,
  });

  const deferredSearch = useDeferredValue(librarySearch);

  const libraryArtists = useLibraryArtists({
    enabled: isLibraryActive && librarySubView === 'artists',
    libraryVersion,
    onError: (e) => showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true),
  });

  const albumsWithCoverCount = useMemo(() => albums.filter((a) => !!a.cover_path).length, [albums]);
  const albumsWithoutCoverCount = useMemo(
    () => albums.filter((a) => !a.cover_path && !a.is_placeholder).length,
    [albums],
  );

  const sortedAlbums = useMemo(
    () =>
      isLibraryActive
        ? listAlbums(albums, {
            search: deferredSearch,
            albumCoverFilter,
            albumSortField,
            albumSortOrder,
          })
        : albums,
    [albumCoverFilter, albumSortField, albumSortOrder, albums, deferredSearch, isLibraryActive],
  );

  /** Changes whenever the set of listed tracks does; the order and the page do not count. */
  const libraryFilterKey = JSON.stringify([
    smartPlaylistFilter,
    smartPlaylists.revision,
    libraryFormatFilter,
    deferredSearch,
    hideDuplicates,
    facetSelectedFormat,
    facetSelectedArtist,
    facetSelectedComposer,
    facetSelectedAlbumId,
    trackFilters,
  ]);
  const queryFilterKey = `${sortField}|${sortOrder}|${groupBy}|${trackPageSize}|${libraryFilterKey}`;
  // Page resets to 1 synchronously in render whenever filters/sort/groupBy/pageSize change,
  // avoiding a wasted SQLite query for the stale page number.
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: queryFilterKey, page: 1 });
  const trackPageNumber = pageState.key === queryFilterKey ? pageState.page : 1;
  const setTrackPageNumber = useCallback(
    (page: number) => setPageState({ key: queryFilterKey, page }),
    [queryFilterKey],
  );

  const buildCurrentTrackQuery = useCallback(
    (overrides?: Partial<LibraryTrackQuery>): LibraryTrackQuery => {
      const savedId = smartPlaylistFilter.startsWith('saved:')
        ? Number(smartPlaylistFilter.slice('saved:'.length))
        : null;
      return {
        search: deferredSearch.trim() || null,
        format_filter: libraryFormatFilter === 'all' ? null : libraryFormatFilter,
        smart_filter: savedId !== null || smartPlaylistFilter === 'all' ? null : smartPlaylistFilter,
        smart_playlist_id: savedId !== null && Number.isFinite(savedId) ? savedId : null,
        facet_format: facetSelectedFormat,
        facet_artist: facetSelectedArtist,
        facet_composer: facetSelectedComposer,
        facet_album_id: facetSelectedAlbumId,
        ...trackFilterQuery(trackFilters),
        group_by: groupBy === 'none' ? null : groupBy,
        hide_duplicates: hideDuplicates,
        sort_field: sortField,
        sort_order: sortOrder,
        page: trackPageNumber,
        page_size: trackPageSize,
        include_letter_offsets: true,
        ...overrides,
      };
    },
    [
      deferredSearch,
      facetSelectedAlbumId,
      facetSelectedArtist,
      facetSelectedComposer,
      facetSelectedFormat,
      groupBy,
      hideDuplicates,
      libraryFormatFilter,
      smartPlaylistFilter,
      sortField,
      sortOrder,
      trackFilters,
      trackPageNumber,
      trackPageSize,
    ],
  );

  const [trackPageError, setTrackPageError] = useState<string | null>(null);
  /** What stays the same on every page of the list that was read last. */
  const listFactsRef = useRef<ListFacts | null>(null);
  const readPage = useCallback(
    async (listKey: string): Promise<LibraryTrackPage | undefined> => {
      const known = listFactsRef.current?.listKey === listKey ? listFactsRef.current : null;
      if (known) {
        const query = buildCurrentTrackQuery({ include_letter_offsets: false, skip_summary: true });
        const res = await invoke<LibraryTrackPage | undefined>('query_library_tracks', { query });
        // Another length means that the list itself has changed.
        if (res?.total === known.total) return { ...res, ...known.facts };
      }
      const res = await invoke<LibraryTrackPage | undefined>('query_library_tracks', { query: buildCurrentTrackQuery() });
      if (res) {
        const { library_total, library_duration_ms, letter_offsets } = res;
        listFactsRef.current = { listKey, total: res.total, facts: { library_total, library_duration_ms, letter_offsets } };
      }
      return res;
    },
    [buildCurrentTrackQuery],
  );

  // Reads the page whenever the Library tab is active and the list or the library changes.
  useEffect(() => {
    if (!isLibraryActive) return;
    const seq = ++querySeqRef.current;
    readPage(`${libraryVersion}|${queryFilterKey}`)
      .then((res) => {
        if (seq !== querySeqRef.current) return;
        if (res && Array.isArray(res.tracks)) {
          setTrackPageError(null);
          setTrackPage(res);
          setLibrarySummary((prev) => ({
            ...prev,
            total_tracks: res.library_total,
            total_duration_ms: res.library_duration_ms,
          }));
        }
      })
      .catch((e: unknown) => {
        if (seq !== querySeqRef.current) return;
        setTrackPageError(errorMessage(e));
      });
  }, [isLibraryActive, readPage, libraryVersion, queryFilterKey, setLibrarySummary, setTrackPage]);

  /** The tracks of the current list in its order, not only the page on screen; at most `limit` when given. */
  const fetchListedTracks = useCallback(
    async (overrides?: Partial<LibraryTrackQuery>, limit = Infinity): Promise<TrackRecord[]> => {
      const listed: TrackRecord[] = [];
      for (let page = 1; ; page += 1) {
        const remaining = limit - listed.length;
        if (remaining <= 0) return listed;
        const pageSize = Math.min(remaining, FULL_LIST_PAGE_SIZE);
        const query = buildCurrentTrackQuery({
          ...overrides,
          page,
          page_size: pageSize,
          include_letter_offsets: false,
          skip_groups: true,
          skip_summary: true,
        });
        const res = await invoke<LibraryTrackPage | undefined>('query_library_tracks', { query });
        if (!res || !Array.isArray(res.tracks)) return listed;
        listed.push(...res.tracks);
        if (res.tracks.length === 0 || listed.length >= Math.min(res.total, limit)) {
          return Number.isFinite(limit) && listed.length > limit ? listed.slice(0, limit) : listed;
        }
      }
    },
    [buildCurrentTrackQuery],
  );

  /** The ids of the whole current list, in its order. */
  const fetchListedTrackIds = useCallback(async (): Promise<number[]> => {
    return (await invoke<number[] | undefined>('query_library_track_ids', { query: buildCurrentTrackQuery() })) ?? [];
  }, [buildCurrentTrackQuery]);

  /** Place of a track in the whole current list, counted from 0; `null` when it is not listed. */
  const findListedTrack = useCallback(
    async (trackId: number): Promise<number | null> =>
      (await invoke<number | null | undefined>('find_library_track_index', { query: buildCurrentTrackQuery(), trackId })) ?? null,
    [buildCurrentTrackQuery],
  );

  return {
    librarySubView,
    setLibrarySubView,
    selectedArtistName,
    setSelectedArtistName,
    librarySearch,
    setLibrarySearch,
    librarySearchInputRef,
    libraryFormatFilter,
    setLibraryFormatFilter,
    isFacetsFilterEnabled,
    setIsFacetsFilterEnabled,
    facetSelectedArtist,
    setFacetSelectedArtist,
    facetSelectedComposer,
    setFacetSelectedComposer,
    facetSelectedAlbumId,
    setFacetSelectedAlbumId,
    facetSelectedFormat,
    setFacetSelectedFormat,
    trackFilters,
    updateTrackFilters,
    clearTrackFilters,
    groupBy,
    setGroupBy,
    libraryFilterKey,
    fetchListedTracks,
    fetchListedTrackIds,
    findListedTrack,
    smartPlaylistFilter,
    setSmartPlaylistFilter,
    smartPlaylists,
    selectSmartPlaylist,
    hideDuplicates,
    setHideDuplicates,
    sortField,
    setSortField,
    sortOrder,
    setSortOrder,
    handleSort,
    albumSortField,
    setAlbumSortField,
    albumSortOrder,
    setAlbumSortOrder,
    albumViewMode,
    setAlbumViewMode,
    albumGridSize,
    setAlbumGridSize,
    albumCoverFilter,
    setAlbumCoverFilter,
    albumsWithCoverCount,
    albumsWithoutCoverCount,
    libraryArtists,
    sortedAlbums,
    /** Why the page on screen could not be read; `null` once a read succeeds. */
    trackPageError,
    buildCurrentTrackQuery,
    trackPageNumber,
    setTrackPageNumber,
    trackPageSize,
    setTrackPageSize,
  };
}
