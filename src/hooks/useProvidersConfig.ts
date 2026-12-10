import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../api/ipc';
import {
  clearSearchStreamCache,
  configureJellyfinProvider,
  configureNavidromeProvider,
  getSearchCacheStats,
  getYouTubeStreamQuality,
  importYouTubeBrowserCookies,
  listSearchProviders,
  openYouTubeAuthBrowser,
  setActiveSearchProvider,
  setSearchProviderEnabled,
  setYouTubeStreamQuality,
  signInYouTubeProvider,
  signOutSearchProvider,
  updateSearchCacheSettings,
} from '../api/search';
import { TOOLS_UPDATED_EVENT, getToolsStatus } from '../api/tools';
import { useTauriEvent } from './useTauriEvent';
import { cacheStatsStore, providersStore, toolsStatusStore, youtubeQualityStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';
import type {
  ProviderCacheStats,
  ProviderStatus,
  YouTubeStreamQuality,
} from '../types/integrations';
import type { ExternalToolsStatus } from '../types/tools';

export const PROVIDERS_CHANGED_EVENT = 'auralune:providers-changed';
let nextInstanceToken = 1;
const NO_PROVIDERS: ProviderStatus[] = [];

/** The provider in use: the active one among those switched on, else the first. */
function pickActiveProvider(list: ProviderStatus[]): ProviderStatus | null {
  const enabledList = list.filter((p) => p.is_enabled);
  return enabledList.find((p) => p.is_active) ?? enabledList[0] ?? null;
}

export function notifyProvidersChanged(sourceToken: number): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<number>(PROVIDERS_CHANGED_EVENT, { detail: sourceToken }),
    );
  }
}

export interface UseProvidersConfigOptions {
  enabled?: boolean;
  showMessage?: (msg: string, isError?: boolean) => void;
  onActiveProviderChanged?: (provider: ProviderStatus | null, forceReload?: boolean) => void;
  onProviderCacheReset?: (providerId: string) => void;
}

/**
 * Manages music provider credentials, enable/active state, and disk cache settings
 * without triggering search or browse-category network requests.
 */
export function useProvidersConfig({
  enabled = true,
  showMessage,
  onActiveProviderChanged,
  onProviderCacheReset,
}: UseProvidersConfigOptions = {}) {
  // Shared with every other instance and kept while Settings is closed.
  const storedProviders = useSnapshot(providersStore);
  const providers = storedProviders ?? NO_PROVIDERS;
  const cacheStats = useSnapshot(cacheStatsStore);
  const toolsStatus = useSnapshot(toolsStatusStore);
  const youtubeQuality = useSnapshot(youtubeQualityStore) ?? 'best';
  const [isLoadingProviders, setIsLoadingProviders] = useState(enabled);
  const [activeProviderId, setActiveProviderId] = useState<string>(
    () => pickActiveProvider(providersStore.get() ?? NO_PROVIDERS)?.id ?? 'youtube',
  );
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [instanceToken] = useState(() => nextInstanceToken++);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.is_enabled),
    [providers],
  );

  const activeProvider = useMemo(() => {
    if (enabledProviders.length === 0) return null;
    return (
      enabledProviders.find((p) => p.id === activeProviderId) ??
      enabledProviders.find((p) => p.is_active) ??
      enabledProviders[0] ??
      null
    );
  }, [enabledProviders, activeProviderId]);

  const refreshCacheStats = useCallback(async () => {
    try {
      const stats = await getSearchCacheStats();
      if (stats) cacheStatsStore.set(stats);
    } catch {
      // Non-fatal: Settings UI falls back to 2048 MB defaults if stats are unavailable.
    }
  }, []);

  const refreshToolsStatus = useCallback(async () => {
    try {
      const status = await getToolsStatus();
      if (status) toolsStatusStore.set(status);
    } catch {
      // Non-fatal: older mocks or non-Tauri environments may not return tool status.
    }
  }, []);

  const refreshYouTubeQuality = useCallback(async () => {
    try {
      youtubeQualityStore.set(await getYouTubeStreamQuality());
    } catch {
      // Non-fatal: the selector shows the default until settings can be read.
    }
  }, []);

  const refreshProviders = useCallback(async () => {
    setIsLoadingProviders(true);
    // These fill in on their own: the tool version probes are slow and must not hold the list back.
    void refreshCacheStats();
    void refreshToolsStatus();
    void refreshYouTubeQuality();
    try {
      const list = await listSearchProviders();
      providersStore.set(list);
      const active = pickActiveProvider(list);
      setActiveProviderId(active ? active.id : '');
      onActiveProviderChanged?.(active, false);
    } catch (e: unknown) {
      showMessage?.(errorMessage(e), true);
    } finally {
      setIsLoadingProviders(false);
    }
  }, [onActiveProviderChanged, refreshCacheStats, refreshToolsStatus, refreshYouTubeQuality, showMessage]);

  useEffect(() => {
    if (!enabled) return;
    void refreshProviders();
  }, [enabled, refreshProviders]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const handler = (event: Event) => {
      if ((event as CustomEvent<number>).detail === instanceToken) return;
      void refreshProviders();
    };
    window.addEventListener(PROVIDERS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(PROVIDERS_CHANGED_EVENT, handler);
  }, [enabled, instanceToken, refreshProviders]);

  const applyActivatedProvider = useCallback(
    (updated: ProviderStatus, forceReload = false) => {
      onProviderCacheReset?.(updated.id);
      providersStore.set((prev) =>
        prev &&
        prev.map((p) => ({
          ...p,
          is_active: p.id === updated.id,
          ...(p.id === updated.id ? updated : {}),
        })),
      );
      setActiveProviderId(updated.id);
      onActiveProviderChanged?.(updated, forceReload);
      notifyProvidersChanged(instanceToken);
    },
    [instanceToken, onActiveProviderChanged, onProviderCacheReset],
  );

  const selectProvider = useCallback(
    async (providerId: string): Promise<ProviderStatus | null> => {
      setAuthError(null);
      try {
        const updated = await setActiveSearchProvider(providerId);
        applyActivatedProvider(updated, false);
        return updated;
      } catch (e: unknown) {
        const msg = errorMessage(e);
        setAuthError(msg);
        showMessage?.(msg, true);
        return null;
      }
    },
    [applyActivatedProvider, showMessage],
  );

  const toggleProviderEnabled = useCallback(
    async (providerId: string, nextEnabled: boolean): Promise<ProviderStatus[] | null> => {
      setAuthError(null);
      try {
        const list = await setSearchProviderEnabled(providerId, nextEnabled);
        providersStore.set(list);
        const nextActive = pickActiveProvider(list);
        setActiveProviderId(nextActive ? nextActive.id : '');
        onActiveProviderChanged?.(nextActive, false);
        notifyProvidersChanged(instanceToken);
        return list;
      } catch (e: unknown) {
        const msg = errorMessage(e);
        setAuthError(msg);
        showMessage?.(msg, true);
        return null;
      }
    },
    [instanceToken, onActiveProviderChanged, showMessage],
  );

  const configureSelfHosted = useCallback(
    async (
      providerId: 'navidrome' | 'jellyfin',
      serverUrl: string,
      username: string,
      password: string,
    ): Promise<boolean> => {
      setIsSubmittingAuth(true);
      setAuthError(null);
      try {
        const updated =
          providerId === 'jellyfin'
            ? await configureJellyfinProvider(serverUrl, username, password)
            : await configureNavidromeProvider(serverUrl, username, password);
        applyActivatedProvider(updated, true);
        return true;
      } catch (e: unknown) {
        setAuthError(errorMessage(e));
        return false;
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [applyActivatedProvider],
  );

  const configureNavidrome = useCallback(
    (serverUrl: string, username: string, password: string) =>
      configureSelfHosted('navidrome', serverUrl, username, password),
    [configureSelfHosted],
  );

  const configureJellyfin = useCallback(
    (serverUrl: string, username: string, password: string) =>
      configureSelfHosted('jellyfin', serverUrl, username, password),
    [configureSelfHosted],
  );

  const signInYouTube = useCallback(
    async (cookie: string): Promise<boolean> => {
      setIsSubmittingAuth(true);
      setAuthError(null);
      try {
        const updated = await signInYouTubeProvider(cookie);
        applyActivatedProvider(updated, true);
        return true;
      } catch (e: unknown) {
        setAuthError(errorMessage(e));
        return false;
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [applyActivatedProvider],
  );

  const openYouTubeBrowserAuth = useCallback(async (): Promise<boolean> => {
    setAuthError(null);
    try {
      await openYouTubeAuthBrowser();
      return true;
    } catch (e: unknown) {
      setAuthError(errorMessage(e));
      return false;
    }
  }, []);

  const importYouTubeFromBrowser = useCallback(
    async (options?: { quietNoSession?: boolean }): Promise<boolean> => {
      setIsSubmittingAuth(true);
      setAuthError(null);
      try {
        const updated = await importYouTubeBrowserCookies();
        applyActivatedProvider(updated, true);
        return true;
      } catch (e: unknown) {
        const msg = errorMessage(e);
        if (!options?.quietNoSession || !msg.includes('No active YouTube Music session')) {
          setAuthError(msg);
        }
        return false;
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [applyActivatedProvider],
  );

  const isTauriRuntime =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  useTauriEvent<ProviderStatus>(
    'auralune://provider-auth-updated',
    (updated) => {
      setAuthError(null);
      applyActivatedProvider(updated, true);
    },
    enabled && isTauriRuntime,
  );

  const updateYouTubeQuality = useCallback(
    async (quality: YouTubeStreamQuality): Promise<boolean> => {
      const previous = youtubeQuality;
      youtubeQualityStore.set(quality);
      try {
        await setYouTubeStreamQuality(quality);
        notifyProvidersChanged(instanceToken);
        return true;
      } catch (e: unknown) {
        youtubeQualityStore.set(previous);
        showMessage?.(errorMessage(e), true);
        return false;
      }
    },
    [instanceToken, showMessage, youtubeQuality],
  );

  const updateCacheSettings = useCallback(
    async (cacheEnabled: boolean, maxCacheMb: number): Promise<ProviderCacheStats | null> => {
      setIsSubmittingAuth(true);
      setAuthError(null);
      try {
        const stats = await updateSearchCacheSettings(cacheEnabled, maxCacheMb);
        cacheStatsStore.set(stats);
        notifyProvidersChanged(instanceToken);
        return stats;
      } catch (e: unknown) {
        const msg = errorMessage(e);
        setAuthError(msg);
        showMessage?.(msg, true);
        return null;
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [instanceToken, showMessage],
  );

  const clearStreamCache = useCallback(async (): Promise<number> => {
    try {
      const freed = await clearSearchStreamCache();
      onProviderCacheReset?.('__all__');
      await refreshCacheStats();
      notifyProvidersChanged(instanceToken);
      return freed;
    } catch (e: unknown) {
      const msg = errorMessage(e);
      setAuthError(msg);
      showMessage?.(msg, true);
      return 0;
    }
  }, [instanceToken, onProviderCacheReset, refreshCacheStats, showMessage]);

  const signOutProvider = useCallback(
    async (providerId: string): Promise<boolean> => {
      setIsSubmittingAuth(true);
      setAuthError(null);
      try {
        const updated = await signOutSearchProvider(providerId);
        onProviderCacheReset?.(providerId);
        providersStore.set((prev) => prev && prev.map((p) => (p.id === providerId ? updated : p)));
        if (activeProviderId === providerId) {
          onActiveProviderChanged?.(updated, true);
        }
        notifyProvidersChanged(instanceToken);
        return true;
      } catch (e: unknown) {
        setAuthError(errorMessage(e));
        return false;
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [activeProviderId, instanceToken, onActiveProviderChanged, onProviderCacheReset],
  );

  const switchToGuestMode = useCallback(async () => {
    setAuthError(null);
    let latestProviders = providers;
    let yt = latestProviders.find((p) => p.id === 'youtube');
    if (yt && !yt.is_enabled) {
      const updatedList = await toggleProviderEnabled('youtube', true);
      if (updatedList) {
        latestProviders = updatedList;
        yt = latestProviders.find((p) => p.id === 'youtube');
      }
    }
    if (yt && yt.auth_status.kind === 'signed_in') {
      await signOutProvider('youtube');
    }
    await selectProvider('youtube');
  }, [providers, selectProvider, signOutProvider, toggleProviderEnabled]);

  // A background auto-update changed the tools: refresh the status line and the YouTube limitation.
  useTauriEvent<ExternalToolsStatus>(
    TOOLS_UPDATED_EVENT,
    (status) => {
      toolsStatusStore.set(status);
      void refreshProviders();
    },
    enabled && isTauriRuntime,
  );

  return useMemo(
    () => ({
      providers,
      hasLoadedProviders: storedProviders !== null,
      enabledProviders,
      activeProvider,
      activeProviderId,
      cacheStats,
      toolsStatus,
      isLoadingProviders,
      isSubmittingAuth,
      authError,
      setAuthError,
      refreshProviders,
      selectProvider,
      toggleProviderEnabled,
      configureNavidrome,
      configureJellyfin,
      signInYouTube,
      openYouTubeBrowserAuth,
      importYouTubeFromBrowser,
      signOutProvider,
      switchToGuestMode,
      updateCacheSettings,
      clearStreamCache,
      youtubeQuality,
      updateYouTubeQuality,
    }),
    [
      activeProvider,
      activeProviderId,
      authError,
      cacheStats,
      clearStreamCache,
      configureJellyfin,
      configureNavidrome,
      enabledProviders,
      importYouTubeFromBrowser,
      isLoadingProviders,
      isSubmittingAuth,
      openYouTubeBrowserAuth,
      providers,
      refreshProviders,
      storedProviders,
      selectProvider,
      signInYouTube,
      signOutProvider,
      switchToGuestMode,
      toggleProviderEnabled,
      updateCacheSettings,
      toolsStatus,
      updateYouTubeQuality,
      youtubeQuality,
    ],
  );
}
