import { useCallback, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import {
  browseSearchCategoryDetail,
  getSearchCollection,
  querySearchProvider,
} from '../api/search';
import { useProvidersConfig } from './useProvidersConfig';
import { useRecentSearches } from './useRecentSearches';
import { useSearchCategories } from './useSearchCategories';
import { useSearchPaging } from './useSearchPaging';
import { useSearchPlayback } from './useSearchPlayback';
import type {
  BrowseCategory,
  BrowseSection,
  CatalogItem,
  CatalogItemKind,
  CollectionDetail,
  ProviderStatus,
  SearchResults,
} from '../types/integrations';
import type { AlbumPlaybackBehavior } from '../types/playback';

export type SearchFilterKind = CatalogItemKind | 'all';

/** Items asked for when every kind shares the page. */
const OVERVIEW_LIMIT = 30;
/** Items per page when one kind has the page to itself: a server sends this many, YouTube about 20. */
const KIND_LIMIT = 50;

export interface UseSearchIntegrationsOptions {
  enabled?: boolean;
  /** The "Playback Queue Behavior" setting. */
  albumPlaybackMode?: AlbumPlaybackBehavior;
  refreshQueue?: () => Promise<void>;
  refreshStatus?: () => Promise<void>;
  showMessage?: (msg: string, isError?: boolean) => void;
}

export function useSearchIntegrations({
  enabled = true,
  albumPlaybackMode = 'replace',
  refreshQueue,
  refreshStatus,
  showMessage,
}: UseSearchIntegrationsOptions) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterKind, setFilterKind] = useState<SearchFilterKind>('all');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const { isLoadingMore, loadMoreFailed, loadMoreResults, resetPaging, setResultsKind } =
    useSearchPaging(searchResults, setSearchResults, isSearching, KIND_LIMIT);

  const [selectedCategory, setSelectedCategory] = useState<BrowseCategory | null>(null);
  const [categorySections, setCategorySections] = useState<BrowseSection[]>([]);
  const [isLoadingCategoryDetail, setIsLoadingCategoryDetail] = useState(false);

  const [selectedCollection, setSelectedCollection] = useState<CollectionDetail | null>(null);
  const [isLoadingCollection, setIsLoadingCollection] = useState(false);

  const categorySectionsCacheRef = useRef<Record<string, BrowseSection[]>>({});
  const navGenRef = useRef(0);
  const lastProviderIdRef = useRef<string>('');
  /** How each provider was signed in when last shown. Its lists and their next pages belong to that account. */
  const accountsRef = useRef<Record<string, string>>({});
  /** The query of the latest search, answered or not. */
  const askedQueryRef = useRef('');
  const { addRecentSearch } = useRecentSearches();

  /** Starts a move to another page. What was still loading is dropped, so its loading state ends here. */
  const startNavigation = useCallback(() => {
    setIsSearching(false);
    setIsLoadingCategoryDetail(false);
    setIsLoadingCollection(false);
    return ++navGenRef.current;
  }, []);

  const {
    categories,
    userLibrarySections,
    isLoadingCategories,
    isLoadingCategoryCovers,
    browseError,
    loadCategoriesFor,
    clearCategories,
    forgetCategories,
  } = useSearchCategories(lastProviderIdRef);

  const handleProviderCacheReset = useCallback((providerId: string) => {
    if (providerId === '__all__') {
      forgetCategories(null);
      categorySectionsCacheRef.current = {};
      return;
    }
    forgetCategories(providerId);
    const prefix = `${providerId}:`;
    for (const key of Object.keys(categorySectionsCacheRef.current)) {
      if (key.startsWith(prefix)) {
        delete categorySectionsCacheRef.current[key];
      }
    }
  }, [forgetCategories]);

  const handleActiveProviderChanged = useCallback(
    (active: ProviderStatus | null, forceReload = false) => {
      const nextId = active?.id ?? '';
      // A server or account changed under the same id starts over like another provider.
      const account = JSON.stringify(active?.auth_status ?? null);
      const accountBefore = accountsRef.current[nextId];
      if (accountBefore !== undefined && accountBefore !== account) handleProviderCacheReset(nextId);
      if (lastProviderIdRef.current !== nextId || accountBefore !== account) {
        lastProviderIdRef.current = nextId;
        accountsRef.current[nextId] = account;
        startNavigation();
        resetPaging();
        setSearchQuery('');
        setSearchResults(null);
        setSelectedCategory(null);
        setCategorySections([]);
        setSelectedCollection(null);
        clearCategories();
      }
      if (active) {
        void loadCategoriesFor(active, forceReload);
      } else {
        clearCategories();
      }
    },
    [clearCategories, handleProviderCacheReset, loadCategoriesFor, resetPaging, startNavigation],
  );

  const config = useProvidersConfig({
    enabled,
    showMessage,
    onActiveProviderChanged: handleActiveProviderChanged,
    onProviderCacheReset: handleProviderCacheReset,
  });

  const runSearch = useCallback(
    async (queryOverride?: string, kindOverride?: SearchFilterKind) => {
      const q = (queryOverride ?? searchQuery).trim();
      const targetKind = kindOverride ?? filterKind;
      if (!q) {
        resetPaging();
        setSearchResults(null);
        return;
      }
      if (!config.activeProvider) return;
      if (config.activeProvider.auth_status.kind === 'signed_out') {
        showMessage?.(
          config.activeProvider.limitation?.summary || 'Connect this provider before searching.',
          true,
        );
        return;
      }

      // A filter chip asks the same search again, which keeps its place among the recent ones.
      if (kindOverride === undefined) addRecentSearch(q);
      const gen = startNavigation();
      const kind = targetKind === 'all' ? null : targetKind;
      askedQueryRef.current = q;
      resetPaging();
      setIsSearching(true);
      setSelectedCategory(null);
      setSelectedCollection(null);
      try {
        const res = await querySearchProvider(
          config.activeProvider.id,
          q,
          kind,
          kind ? KIND_LIMIT : OVERVIEW_LIMIT,
        );
        if (navGenRef.current !== gen) return;
        setResultsKind(kind);
        setSearchResults(res);
      } catch (e: unknown) {
        if (navGenRef.current !== gen) return;
        showMessage?.(errorMessage(e), true);
      } finally {
        if (navGenRef.current === gen) {
          setIsSearching(false);
        }
      }
    },
    [addRecentSearch, config.activeProvider, filterKind, resetPaging, searchQuery, setResultsKind, showMessage, startNavigation],
  );

  const changeFilterKind = useCallback(
    (next: SearchFilterKind) => {
      setFilterKind(next);
      // A running search has no results yet, and the field may have been erased by hand.
      const q = searchQuery.trim() || askedQueryRef.current;
      if (q && (searchResults || isSearching)) {
        void runSearch(q, next);
      }
    },
    [isSearching, runSearch, searchQuery, searchResults],
  );

  const isPageOpen = Boolean(selectedCategory || selectedCollection || isLoadingCollection);

  /**
   * Empties the search field. On the results it also leaves them, back to browsing. An open
   * album, artist, playlist or category stays, and so do the results it was opened from.
   */
  const clearSearch = useCallback(() => {
    setSearchQuery('');
    if (isPageOpen) return;
    startNavigation();
    resetPaging();
    // The filter chips are hidden without results, so a kind left on would filter unseen.
    setFilterKind('all');
    setSearchResults(null);
  }, [isPageOpen, resetPaging, startNavigation]);

  const openCategory = useCallback(
    async (category: BrowseCategory) => {
      const gen = startNavigation();
      const cacheKey = `${category.provider_id}:${category.id}:${category.params ?? ''}`;
      setSelectedCategory(category);
      setSelectedCollection(null);
      const cached = categorySectionsCacheRef.current[cacheKey];
      if (cached) {
        setCategorySections(cached);
        return;
      }
      setCategorySections([]);
      setIsLoadingCategoryDetail(true);
      try {
        const page = await browseSearchCategoryDetail(
          category.provider_id,
          category.id,
          category.params,
        );
        if (navGenRef.current !== gen) return;
        const sections = page?.sections ?? [];
        if (page?.is_complete) categorySectionsCacheRef.current[cacheKey] = sections;
        setCategorySections(sections);
      } catch (e: unknown) {
        if (navGenRef.current !== gen) return;
        showMessage?.(errorMessage(e), true);
      } finally {
        if (navGenRef.current === gen) {
          setIsLoadingCategoryDetail(false);
        }
      }
    },
    [showMessage, startNavigation],
  );

  const backFromCategory = useCallback(() => {
    startNavigation();
    setSelectedCategory(null);
    setCategorySections([]);
  }, [startNavigation]);

  const openCollection = useCallback(
    async (item: CatalogItem) => {
      if (item.kind === 'track') return;
      const gen = startNavigation();
      setIsLoadingCollection(true);
      try {
        const detail = await getSearchCollection(
          item.provider_id,
          item.kind,
          item.id,
          item.browse_params,
        );
        if (navGenRef.current !== gen) return;
        setSelectedCollection(detail);
      } catch (e: unknown) {
        if (navGenRef.current !== gen) return;
        showMessage?.(errorMessage(e), true);
      } finally {
        if (navGenRef.current === gen) {
          setIsLoadingCollection(false);
        }
      }
    },
    [showMessage, startNavigation],
  );

  const backFromCollection = useCallback(() => {
    startNavigation();
    setSelectedCollection(null);
    // The field may have been cleared meanwhile; the results on screen again are for this query.
    if (searchResults) setSearchQuery((current) => current || searchResults.query);
  }, [searchResults, startNavigation]);

  const { startingItemId, playItems, queueItems } = useSearchPlayback({
    albumPlaybackMode,
    refreshQueue,
    refreshStatus,
    showMessage,
  });

  const retryBrowse = useCallback(async () => {
    if (config.activeProvider) {
      await loadCategoriesFor(config.activeProvider, true);
    } else {
      await config.refreshProviders();
    }
  }, [config, loadCategoriesFor]);

  return useMemo(
    () => ({
      ...config,
      searchQuery,
      setSearchQuery,
      filterKind,
      changeFilterKind,
      searchResults,
      isSearching,
      isLoadingMore,
      loadMoreFailed,
      loadMoreResults,
      categories,
      userLibrarySections,
      isLoadingCategories,
      isLoadingCategoryCovers,
      browseError,
      selectedCategory,
      categorySections,
      isLoadingCategoryDetail,
      selectedCollection,
      isLoadingCollection,
      startingItemId,
      runSearch,
      clearSearch,
      retryBrowse,
      openCategory,
      backFromCategory,
      openCollection,
      backFromCollection,
      playItems,
      queueItems,
    }),
    [
      backFromCategory,
      backFromCollection,
      browseError,
      categories,
      categorySections,
      changeFilterKind,
      clearSearch,
      config,
      filterKind,
      isLoadingCategories,
      isLoadingCategoryCovers,
      isLoadingCategoryDetail,
      isLoadingCollection,
      isSearching,
      isLoadingMore,
      loadMoreFailed,
      loadMoreResults,
      startingItemId,
      openCategory,
      openCollection,
      playItems,
      queueItems,
      retryBrowse,
      runSearch,
      searchQuery,
      searchResults,
      selectedCategory,
      selectedCollection,
      userLibrarySections,
    ],
  );
}
