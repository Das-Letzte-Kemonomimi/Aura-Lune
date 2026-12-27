import { useCallback, useRef, useState, type RefObject } from 'react';
import { errorMessage } from '../api/ipc';
import { browseSearchCategories, fetchSearchCategoryCovers, getSearchUserLibrary } from '../api/search';
import type { BrowseCategory, BrowseSection, ProviderStatus } from '../types/integrations';

/**
 * The start page of a search provider: its categories with their covers, and the signed-in user's library.
 * Both are cached per provider. Only the latest load may write; `activeProviderIdRef` also drops answers
 * for a provider that is no longer shown.
 */
export function useSearchCategories(activeProviderIdRef: RefObject<string>) {
  const [categories, setCategories] = useState<BrowseCategory[]>([]);
  const [userLibrarySections, setUserLibrarySections] = useState<BrowseSection[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [isLoadingCategoryCovers, setIsLoadingCategoryCovers] = useState(false);

  const categoriesCacheRef = useRef<Record<string, BrowseCategory[]>>({});
  const userLibraryCacheRef = useRef<Record<string, BrowseSection[]>>({});
  const categoriesGenRef = useRef(0);
  const coversFetchGenRef = useRef(0);
  const userLibGenRef = useRef(0);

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
      const page = await getSearchUserLibrary(provider.id);
      if (userLibGenRef.current !== gen || activeProviderIdRef.current !== provider.id) return;
      const sections = page?.sections ?? [];
      if (page?.is_complete) userLibraryCacheRef.current[provider.id] = sections;
      setUserLibrarySections(sections);
    } catch {
      if (userLibGenRef.current !== gen || activeProviderIdRef.current !== provider.id) return;
      setUserLibrarySections([]);
    }
  }, [activeProviderIdRef]);

  const loadCategoriesFor = useCallback(
    async (provider: ProviderStatus, force = false) => {
      const gen = ++categoriesGenRef.current;
      void loadUserLibraryFor(provider, force);
      // An overtaken load no longer ends the loading state itself.
      setIsLoadingCategories(false);
      if (!provider.capabilities.supports_browse) {
        setCategories([]);
        setBrowseError(null);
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
        if (categoriesGenRef.current !== gen || activeProviderIdRef.current !== provider.id) return;
        const list = Array.isArray(rawList) ? rawList : [];
        categoriesCacheRef.current[provider.id] = list;
        setCategories(list);
        enrichCategoryCovers(provider.id, list);
      } catch (e: unknown) {
        if (categoriesGenRef.current !== gen || activeProviderIdRef.current !== provider.id) return;
        const msg = errorMessage(e);
        setBrowseError(msg);
        setCategories([]);
      } finally {
        if (categoriesGenRef.current === gen) setIsLoadingCategories(false);
      }
    },
    [activeProviderIdRef, enrichCategoryCovers, loadUserLibraryFor],
  );

  /** Empties the page and drops every load that is still running. */
  const clearCategories = useCallback(() => {
    categoriesGenRef.current += 1;
    coversFetchGenRef.current += 1;
    userLibGenRef.current += 1;
    setIsLoadingCategories(false);
    setIsLoadingCategoryCovers(false);
    setCategories([]);
    setUserLibrarySections([]);
    setBrowseError(null);
  }, []);

  /** Forgets what is cached for one provider, or for all of them. */
  const forgetCategories = useCallback((providerId: string | null) => {
    if (providerId === null) {
      categoriesCacheRef.current = {};
      userLibraryCacheRef.current = {};
      return;
    }
    delete categoriesCacheRef.current[providerId];
    delete userLibraryCacheRef.current[providerId];
  }, []);

  return {
    categories,
    userLibrarySections,
    isLoadingCategories,
    isLoadingCategoryCovers,
    browseError,
    loadCategoriesFor,
    clearCategories,
    forgetCategories,
  };
}
