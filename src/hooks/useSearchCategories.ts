import { useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { browseSearchCategories, fetchSearchCategoryCovers, getSearchUserLibrary } from '../api/search';
import type { BrowseCategory, BrowseSection, ProviderStatus } from '../types/integrations';
import { useStableCallback } from './useStableCallback';

/** Categories whose covers are asked for together. */
const COVER_BATCH = 6;

/**
 * The start page of a search provider: its categories with their covers, and the signed-in user's library.
 * Both are cached per provider. Only the latest load may write.
 */
export function useSearchCategories() {
  const [categories, setCategories] = useState<BrowseCategory[]>([]);
  const [userLibrarySections, setUserLibrarySections] = useState<BrowseSection[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [isLoadingCategoryCovers, setIsLoadingCategoryCovers] = useState(false);

  const categoriesCacheRef = useRef(new Map<string, BrowseCategory[]>());
  const userLibraryCacheRef = useRef(new Map<string, BrowseSection[]>());
  const latestLoadRef = useRef(0);

  /** Drops every load that is still running. Answers whether the load started now is still the latest. */
  const startLoad = () => {
    const load = ++latestLoadRef.current;
    setIsLoadingCategories(false);
    setIsLoadingCategoryCovers(false);
    setBrowseError(null);
    return () => latestLoadRef.current === load;
  };

  const loadCovers = async (providerId: string, list: BrowseCategory[], isLatest: () => boolean) => {
    const missing = list.filter((category) => !category.cover_url);
    if (missing.length === 0) return;
    setIsLoadingCategoryCovers(true);

    const loadBatches = async () => {
      while (isLatest() && missing.length > 0) {
        const batch = missing.splice(0, COVER_BATCH);
        // Without a cover a tile keeps its coloured border, so a failure is not worth a message.
        const covers = await fetchSearchCategoryCovers(providerId, batch).catch(() => null);
        if (!covers || !isLatest()) continue;
        const addCovers = (items: BrowseCategory[]) =>
          items.map((item) => ({ ...item, cover_url: item.cover_url || (covers[item.id] ?? null) }));
        const cached = categoriesCacheRef.current.get(providerId);
        if (cached) categoriesCacheRef.current.set(providerId, addCovers(cached));
        setCategories(addCovers);
      }
    };
    // Two at a time, so that a slow batch does not hold back the others.
    await Promise.all([loadBatches(), loadBatches()]);
    if (isLatest()) setIsLoadingCategoryCovers(false);
  };

  const loadUserLibrary = async (provider: ProviderStatus, force: boolean, isLatest: () => boolean) => {
    if (provider.auth_status.kind !== 'signed_in' || !provider.capabilities.supports_user_library) {
      setUserLibrarySections([]);
      return;
    }
    const cached = force ? undefined : userLibraryCacheRef.current.get(provider.id);
    if (cached) {
      setUserLibrarySections(cached);
      return;
    }
    const page = await getSearchUserLibrary(provider.id).catch(() => null);
    if (!isLatest()) return;
    if (page?.is_complete) userLibraryCacheRef.current.set(provider.id, page.sections);
    setUserLibrarySections(page?.sections ?? []);
  };

  const loadCategoriesFor = useStableCallback(async (provider: ProviderStatus, force: boolean) => {
    const isLatest = startLoad();
    void loadUserLibrary(provider, force, isLatest);
    if (!provider.capabilities.supports_browse || provider.auth_status.kind === 'signed_out') {
      setCategories([]);
      return;
    }
    let list = force ? undefined : categoriesCacheRef.current.get(provider.id);
    if (!list) {
      setIsLoadingCategories(true);
      try {
        list = await browseSearchCategories(provider.id);
      } catch (e: unknown) {
        if (!isLatest()) return;
        setBrowseError(errorMessage(e));
        setCategories([]);
        setIsLoadingCategories(false);
        return;
      }
      if (!isLatest()) return;
      setIsLoadingCategories(false);
      categoriesCacheRef.current.set(provider.id, list);
    }
    setCategories(list);
    void loadCovers(provider.id, list, isLatest);
  });

  /** Empties the page and drops every load that is still running. */
  const clearCategories = useStableCallback(() => {
    startLoad();
    setCategories([]);
    setUserLibrarySections([]);
  });

  /** Forgets what is cached for one provider, or for all of them (`null`). */
  const forgetCategories = useStableCallback((providerId: string | null) => {
    for (const cache of [categoriesCacheRef.current, userLibraryCacheRef.current]) {
      if (providerId === null) cache.clear();
      else cache.delete(providerId);
    }
  });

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
