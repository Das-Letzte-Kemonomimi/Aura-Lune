import { useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { browseSearchCategoryDetail, getSearchCollection, querySearchProvider } from '../api/search';
import type {
  BrowseCategory,
  BrowseSection,
  CatalogItem,
  CatalogItemKind,
  CollectionDetail,
  ProviderStatus,
  SearchResults,
} from '../types/integrations';
import { useProvidersConfig } from './useProvidersConfig';
import { useRecentSearches } from './useRecentSearches';
import { useSearchCategories } from './useSearchCategories';
import { useSearchPaging } from './useSearchPaging';
import { useSearchPlayback, type UseSearchPlaybackOptions } from './useSearchPlayback';
import { useShallowMemo } from './useShallowMemo';
import { useStableCallback } from './useStableCallback';

export type SearchFilterKind = CatalogItemKind | 'all';

/** Items asked for when every kind shares the page. */
const OVERVIEW_LIMIT = 30;
/** Items per page when one kind has the page to itself: a server sends this many, YouTube about 20. */
const KIND_LIMIT = 50;

export interface UseSearchIntegrationsOptions extends UseSearchPlaybackOptions {
  enabled?: boolean;
}

export function useSearchIntegrations({ enabled = true, ...playbackOptions }: UseSearchIntegrationsOptions) {
  const { showMessage } = playbackOptions;
  const [searchQuery, setSearchQuery] = useState('');
  const [filterKind, setFilterKind] = useState<SearchFilterKind>('all');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<BrowseCategory | null>(null);
  const [categorySections, setCategorySections] = useState<BrowseSection[]>([]);
  const [selectedCollection, setSelectedCollection] = useState<CollectionDetail | null>(null);
  /** The page that is on its way. */
  const [loadingPage, setLoadingPage] = useState<'results' | 'category' | 'collection' | null>(null);
  const isSearching = loadingPage === 'results';

  const resultsKindRef = useRef<CatalogItemKind | null>(null);
  const { isLoadingMore, loadMoreFailed, loadMoreResults, resetPaging } = useSearchPaging(
    searchResults,
    setSearchResults,
    resultsKindRef,
    isSearching,
    KIND_LIMIT,
  );
  const { loadCategoriesFor, clearCategories, forgetCategories, ...browsing } = useSearchCategories();
  const playback = useSearchPlayback(playbackOptions);
  const { addRecentSearch } = useRecentSearches();

  const categorySectionsCacheRef = useRef(new Map<string, BrowseSection[]>());
  const navigationRef = useRef(0);
  const lastProviderIdRef = useRef('');
  /** How each provider was signed in when last shown. Its lists and their next pages belong to that account. */
  const accountsRef = useRef(new Map<string, string>());
  /** The query of the latest search, answered or not. */
  const askedQueryRef = useRef('');

  /** Starts a move to another page: what was still loading is dropped. */
  const startNavigation = () => {
    setLoadingPage(null);
    return ++navigationRef.current;
  };

  /** Moves to a page that has to be loaded; `show` is not called when the listener has moved on. */
  const navigate = async <T,>(
    page: NonNullable<typeof loadingPage>,
    load: () => Promise<T>,
    show: (answer: T) => void,
  ) => {
    const navigation = startNavigation();
    setLoadingPage(page);
    try {
      const answer = await load();
      if (navigationRef.current === navigation) show(answer);
    } catch (e: unknown) {
      if (navigationRef.current === navigation) showMessage?.(errorMessage(e), true);
    } finally {
      if (navigationRef.current === navigation) setLoadingPage(null);
    }
  };

  const handleProviderCacheReset = (providerId: string | null) => {
    forgetCategories(providerId);
    const cache = categorySectionsCacheRef.current;
    for (const key of cache.keys()) {
      if (providerId === null || key.startsWith(`${providerId}:`)) cache.delete(key);
    }
  };

  const handleActiveProviderChanged = (active: ProviderStatus | null, forceReload: boolean) => {
    const nextId = active?.id ?? '';
    // A server or account changed under the same id starts over like another provider.
    const account = JSON.stringify(active?.auth_status ?? null);
    const accountBefore = accountsRef.current.get(nextId);
    const isAnotherAccount = accountBefore !== account;
    if (accountBefore !== undefined && isAnotherAccount) handleProviderCacheReset(nextId);
    if (lastProviderIdRef.current !== nextId || isAnotherAccount) {
      lastProviderIdRef.current = nextId;
      accountsRef.current.set(nextId, account);
      startNavigation();
      resetPaging();
      setSearchQuery('');
      setSearchResults(null);
      setSelectedCategory(null);
      setCategorySections([]);
      setSelectedCollection(null);
      clearCategories();
    }
    if (active) void loadCategoriesFor(active, forceReload);
    else clearCategories();
  };

  const config = useProvidersConfig({
    enabled,
    showMessage,
    onActiveProviderChanged: handleActiveProviderChanged,
    onProviderCacheReset: handleProviderCacheReset,
  });
  const { activeProvider } = config;

  const runSearch = useStableCallback(async (queryOverride?: string, kindOverride?: SearchFilterKind) => {
    const query = (queryOverride ?? searchQuery).trim();
    if (!query) {
      resetPaging();
      setSearchResults(null);
      return;
    }
    if (!activeProvider) return;
    if (activeProvider.auth_status.kind === 'signed_out') {
      showMessage?.(activeProvider.limitation?.summary || 'Connect this provider before searching.', true);
      return;
    }

    // A filter chip asks the same search again, which keeps its place among the recent ones.
    if (kindOverride === undefined) addRecentSearch(query);
    const filter = kindOverride ?? filterKind;
    const kind = filter === 'all' ? null : filter;
    askedQueryRef.current = query;
    resetPaging();
    setSelectedCategory(null);
    setSelectedCollection(null);
    await navigate(
      'results',
      () => querySearchProvider(activeProvider.id, query, kind, kind ? KIND_LIMIT : OVERVIEW_LIMIT),
      (results) => {
        resultsKindRef.current = kind;
        setSearchResults(results);
      },
    );
  });

  const changeFilterKind = useStableCallback((next: SearchFilterKind) => {
    setFilterKind(next);
    // A running search has no results yet, and the field may have been erased by hand.
    const query = searchQuery.trim() || askedQueryRef.current;
    if (query && (searchResults || isSearching)) void runSearch(query, next);
  });

  /**
   * Empties the search field. On the results it also leaves them, back to browsing. An open
   * album, artist, playlist or category stays, and so do the results it was opened from.
   */
  const clearSearch = useStableCallback(() => {
    setSearchQuery('');
    if (selectedCategory || selectedCollection || loadingPage === 'collection') return;
    startNavigation();
    resetPaging();
    // The filter chips are hidden without results, so a kind left on would filter unseen.
    setFilterKind('all');
    setSearchResults(null);
  });

  const openCategory = useStableCallback(async (category: BrowseCategory) => {
    const { provider_id: providerId, id, params } = category;
    const cacheKey = `${providerId}:${id}:${params ?? ''}`;
    const cached = categorySectionsCacheRef.current.get(cacheKey);
    setSelectedCategory(category);
    setSelectedCollection(null);
    setCategorySections(cached ?? []);
    if (cached) {
      startNavigation();
      return;
    }
    await navigate(
      'category',
      () => browseSearchCategoryDetail(providerId, id, params),
      ({ sections, is_complete: isComplete }) => {
        if (isComplete) categorySectionsCacheRef.current.set(cacheKey, sections);
        setCategorySections(sections);
      },
    );
  });

  const backFromCategory = useStableCallback(() => {
    startNavigation();
    setSelectedCategory(null);
    setCategorySections([]);
  });

  const openCollection = useStableCallback(async ({ kind, provider_id, id, browse_params }: CatalogItem) => {
    if (kind === 'track') return;
    await navigate(
      'collection',
      () => getSearchCollection(provider_id, kind, id, browse_params),
      setSelectedCollection,
    );
  });

  const backFromCollection = useStableCallback(() => {
    startNavigation();
    setSelectedCollection(null);
    // The field may have been cleared meanwhile; the results on screen again are for this query.
    if (searchResults) setSearchQuery((current) => current || searchResults.query);
  });

  const retryBrowse = useStableCallback(async () => {
    if (activeProvider) await loadCategoriesFor(activeProvider, true);
    else await config.refreshProviders();
  });

  return useShallowMemo({
    ...config,
    ...browsing,
    ...playback,
    searchQuery,
    setSearchQuery,
    filterKind,
    changeFilterKind,
    searchResults,
    isSearching,
    isLoadingMore,
    loadMoreFailed,
    loadMoreResults,
    selectedCategory,
    categorySections,
    isLoadingCategoryDetail: loadingPage === 'category',
    selectedCollection,
    isLoadingCollection: loadingPage === 'collection',
    runSearch,
    clearSearch,
    retryBrowse,
    openCategory,
    backFromCategory,
    openCollection,
    backFromCollection,
  });
}
