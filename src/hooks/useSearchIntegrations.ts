import { useCallback, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import {
  browseSearchCategories,
  browseSearchCategoryDetail,
  fetchSearchCategoryCovers,
  getSearchCollection,
  getSearchUserLibrary,
  playSearchItems,
  querySearchProvider,
  queueSearchItems,
} from '../api/search';
import { useProvidersConfig } from './useProvidersConfig';
import type {
  BrowseCategory,
  BrowseSection,
  CatalogItem,
  CatalogItemKind,
  CollectionDetail,
  ProviderStatus,
  QueueInsertMode,
  SearchResults,
} from '../types/integrations';
import type { AlbumPlaybackBehavior } from '../types/playback';

export type SearchFilterKind = CatalogItemKind | 'all';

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

  const [categories, setCategories] = useState<BrowseCategory[]>([]);
  const [userLibrarySections, setUserLibrarySections] = useState<BrowseSection[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState<BrowseCategory | null>(null);
  const [categorySections, setCategorySections] = useState<BrowseSection[]>([]);
  const [isLoadingCategoryDetail, setIsLoadingCategoryDetail] = useState(false);

  const [selectedCollection, setSelectedCollection] = useState<CollectionDetail | null>(null);
  const [isLoadingCollection, setIsLoadingCollection] = useState(false);
  const [isStartingPlayback, setIsStartingPlayback] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [isLoadingCategoryCovers, setIsLoadingCategoryCovers] = useState(false);

  const categoriesCacheRef = useRef<Record<string, BrowseCategory[]>>({});
  const userLibraryCacheRef = useRef<Record<string, BrowseSection[]>>({});
  const categorySectionsCacheRef = useRef<Record<string, BrowseSection[]>>({});
  const coversFetchGenRef = useRef(0);
  const userLibGenRef = useRef(0);
  const navGenRef = useRef(0);
  const lastProviderIdRef = useRef<string>('');

  const enrichCategoryCovers = useCallback(
    (providerId: string, list: BrowseCategory[]) => {
      const missing = list.filter((c) => !c.cover_url);
      const gen = ++coversFetchGenRef.current;
      if (missing.length === 0) {
        setIsLoadingCategoryCovers(false);
        return;
      }

      const BATCH_SIZE = 6;
      const batches: BrowseCategory[][] = [];
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        batches.push(missing.slice(i, i + BATCH_SIZE));
      }

      setIsLoadingCategoryCovers(true);
      let cursor = 0;
      const workerCount = Math.min(2, batches.length);

      const applyCoversMap = (coverMap: Record<string, string>) => {
        if (coversFetchGenRef.current !== gen || !coverMap) return;
        if (Object.keys(coverMap).length === 0) return;
        const merge = (items: BrowseCategory[]) =>
          items.map((item) => {
            const url = coverMap[item.id];
            return url && !item.cover_url ? { ...item, cover_url: url } : item;
          });
        if (categoriesCacheRef.current[providerId]) {
          categoriesCacheRef.current[providerId] = merge(
            categoriesCacheRef.current[providerId],
          );
        }
        setCategories((prev) =>
          prev.some((c) => c.provider_id === providerId) ? merge(prev) : prev,
        );
      };

      const runWorker = async () => {
        while (cursor < batches.length) {
          if (coversFetchGenRef.current !== gen) return;
          const batch = batches[cursor++];
          if (!batch) continue;
          try {
            const coverMap = await fetchSearchCategoryCovers(providerId, batch);
            applyCoversMap(coverMap);
          } catch {
            // Best-effort category cover enrichment; tiles keep their colored border fallback.
          }
        }
      };

      void Promise.all(Array.from({ length: workerCount }, () => runWorker())).finally(
        () => {
          if (coversFetchGenRef.current === gen) {
            setIsLoadingCategoryCovers(false);
          }
        },
      );
    },
    [],
  );

  const loadUserLibraryFor = useCallback(async (provider: ProviderStatus, force = false) => {
    const gen = ++userLibGenRef.current;
    if (
      provider.auth_status.kind !== 'signed_in' ||
      !provider.capabilities.supports_user_library
    ) {
      setUserLibrarySections([]);
      return;
    }
    if (!force && userLibraryCacheRef.current[provider.id]) {
      setUserLibrarySections(userLibraryCacheRef.current[provider.id]);
      return;
    }
    try {
      const sections = await getSearchUserLibrary(provider.id);
      if (userLibGenRef.current !== gen || lastProviderIdRef.current !== provider.id) return;
      const list = Array.isArray(sections) ? sections : [];
      userLibraryCacheRef.current[provider.id] = list;
      setUserLibrarySections(list);
    } catch {
      if (userLibGenRef.current !== gen || lastProviderIdRef.current !== provider.id) return;
      setUserLibrarySections([]);
    }
  }, []);

  const loadCategoriesFor = useCallback(
    async (provider: ProviderStatus, force = false) => {
      void loadUserLibraryFor(provider, force);
      if (!provider.capabilities.supports_browse) {
        setCategories([]);
        return;
      }
      if (provider.auth_status.kind === 'signed_out') {
        setCategories([]);
        setBrowseError(null);
        return;
      }
      if (!force && categoriesCacheRef.current[provider.id]) {
        const cached = categoriesCacheRef.current[provider.id];
        setCategories(cached);
        setBrowseError(null);
        enrichCategoryCovers(provider.id, cached);
        return;
      }
      setIsLoadingCategories(true);
      setBrowseError(null);
      try {
        const rawList = await browseSearchCategories(provider.id);
        if (lastProviderIdRef.current !== provider.id) return;
        const list = Array.isArray(rawList) ? rawList : [];
        categoriesCacheRef.current[provider.id] = list;
        setCategories(list);
        enrichCategoryCovers(provider.id, list);
      } catch (e: unknown) {
        if (lastProviderIdRef.current !== provider.id) return;
        const msg = errorMessage(e);
        setBrowseError(msg);
        setCategories([]);
      } finally {
        setIsLoadingCategories(false);
      }
    },
    [enrichCategoryCovers, loadUserLibraryFor],
  );

  const handleActiveProviderChanged = useCallback(
    (active: ProviderStatus | null, forceReload = false) => {
      const nextId = active?.id ?? '';
      if (lastProviderIdRef.current !== nextId) {
        lastProviderIdRef.current = nextId;
        navGenRef.current += 1;
        setSearchQuery('');
        setSearchResults(null);
        setIsSearching(false);
        setSelectedCategory(null);
        setCategorySections([]);
        setIsLoadingCategoryDetail(false);
        setSelectedCollection(null);
        setIsLoadingCollection(false);
      }
      if (active) {
        void loadCategoriesFor(active, forceReload);
      } else {
        setCategories([]);
        setUserLibrarySections([]);
        setBrowseError(null);
      }
    },
    [loadCategoriesFor],
  );

  const handleProviderCacheReset = useCallback((providerId: string) => {
    if (providerId === '__all__') {
      categoriesCacheRef.current = {};
      userLibraryCacheRef.current = {};
      categorySectionsCacheRef.current = {};
      return;
    }
    delete categoriesCacheRef.current[providerId];
    delete userLibraryCacheRef.current[providerId];
    const prefix = `${providerId}:`;
    for (const key of Object.keys(categorySectionsCacheRef.current)) {
      if (key.startsWith(prefix)) {
        delete categorySectionsCacheRef.current[key];
      }
    }
  }, []);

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

      const gen = ++navGenRef.current;
      setIsSearching(true);
      setSelectedCategory(null);
      setSelectedCollection(null);
      try {
        const res = await querySearchProvider(
          config.activeProvider.id,
          q,
          targetKind === 'all' ? null : targetKind,
          30,
        );
        if (navGenRef.current !== gen) return;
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
    [config.activeProvider, filterKind, searchQuery, showMessage],
  );

  const changeFilterKind = useCallback(
    (next: SearchFilterKind) => {
      setFilterKind(next);
      if (searchQuery.trim() && searchResults) {
        void runSearch(searchQuery, next);
      }
    },
    [runSearch, searchQuery, searchResults],
  );

  const clearSearch = useCallback(() => {
    navGenRef.current += 1;
    setSearchQuery('');
    setSearchResults(null);
    setIsSearching(false);
    setSelectedCategory(null);
    setCategorySections([]);
    setIsLoadingCategoryDetail(false);
    setSelectedCollection(null);
    setIsLoadingCollection(false);
  }, []);

  const goHome = useCallback(() => {
    clearSearch();
  }, [clearSearch]);

  const canGoHome = Boolean(
    searchResults ||
      isSearching ||
      selectedCategory ||
      selectedCollection ||
      isLoadingCollection,
  );

  const openCategory = useCallback(
    async (category: BrowseCategory) => {
      const gen = ++navGenRef.current;
      const cacheKey = `${category.provider_id}:${category.id}:${category.params ?? ''}`;
      setSelectedCategory(category);
      setSelectedCollection(null);
      const cached = categorySectionsCacheRef.current[cacheKey];
      if (cached) {
        setCategorySections(cached);
        setIsLoadingCategoryDetail(false);
        return;
      }
      setCategorySections([]);
      setIsLoadingCategoryDetail(true);
      try {
        const sections = await browseSearchCategoryDetail(
          category.provider_id,
          category.id,
          category.params,
        );
        if (navGenRef.current !== gen) return;
        const list = Array.isArray(sections) ? sections : [];
        categorySectionsCacheRef.current[cacheKey] = list;
        setCategorySections(list);
      } catch (e: unknown) {
        if (navGenRef.current !== gen) return;
        showMessage?.(errorMessage(e), true);
      } finally {
        if (navGenRef.current === gen) {
          setIsLoadingCategoryDetail(false);
        }
      }
    },
    [showMessage],
  );

  const backFromCategory = useCallback(() => {
    navGenRef.current += 1;
    setSelectedCategory(null);
    setCategorySections([]);
    setIsLoadingCategoryDetail(false);
  }, []);

  const openCollection = useCallback(
    async (item: CatalogItem) => {
      if (item.kind === 'track') return;
      const gen = ++navGenRef.current;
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
    [showMessage],
  );

  const backFromCollection = useCallback(() => {
    navGenRef.current += 1;
    setSelectedCollection(null);
    setIsLoadingCollection(false);
  }, []);

  const playItems = useCallback(
    async (items: CatalogItem[], startIndex = 0, wholeList = false) => {
      if (items.length === 0) return;
      setIsStartingPlayback(true);
      // "Single track" is about picking one song. Play all, Shuffle and album or playlist cards
      // ask for a list, so they queue it: playing only its first song would be useless.
      const isList = wholeList || items[startIndex]?.kind !== 'track';
      const mode = albumPlaybackMode === 'single' && isList ? 'replace' : albumPlaybackMode;
      try {
        await playSearchItems(items, startIndex, mode);
        await Promise.all([refreshQueue?.(), refreshStatus?.()]);
      } catch (e: unknown) {
        showMessage?.(errorMessage(e), true);
      } finally {
        setIsStartingPlayback(false);
      }
    },
    [albumPlaybackMode, refreshQueue, refreshStatus, showMessage],
  );

  const queueItems = useCallback(
    async (items: CatalogItem[], mode: QueueInsertMode) => {
      if (items.length === 0) return;
      try {
        await queueSearchItems(items, mode);
        await refreshQueue?.();
      } catch (e: unknown) {
        showMessage?.(errorMessage(e), true);
      }
    },
    [refreshQueue, showMessage],
  );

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
      canGoHome,
      isStartingPlayback,
      runSearch,
      clearSearch,
      goHome,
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
      canGoHome,
      categories,
      categorySections,
      changeFilterKind,
      clearSearch,
      config,
      filterKind,
      goHome,
      isLoadingCategories,
      isLoadingCategoryCovers,
      isLoadingCategoryDetail,
      isLoadingCollection,
      isSearching,
      isStartingPlayback,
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
