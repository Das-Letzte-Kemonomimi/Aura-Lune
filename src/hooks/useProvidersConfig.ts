import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage, logFailure } from '../api/ipc';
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
import { getToolsStatus } from '../api/tools';
import { cacheStatsStore, providersStore, toolsStatusStore, youtubeQualityStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';
import type { ProviderCacheStats, ProviderStatus, YouTubeStreamQuality } from '../types/integrations';
import { useShallowMemo } from './useShallowMemo';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';
import type { ShowMessage } from './useToasts';
import { useToolsUpdated } from './useToolsUpdated';
import { useWindowEvent } from './useWindowEvent';

export const PROVIDERS_CHANGED_EVENT = 'auralune:providers-changed';

declare global {
  interface WindowEventMap {
    /** The detail is the token of the `useProvidersConfig` that made the change and already shows it. */
    [PROVIDERS_CHANGED_EVENT]: CustomEvent<number>;
  }
}

/** The token of a change made elsewhere, so every `useProvidersConfig` loads the providers again. */
const MADE_ELSEWHERE = 0;
let nextInstanceToken = 1;
const NO_PROVIDERS: ProviderStatus[] = [];

/** The provider in use: the active one among those switched on, else the first. */
function pickActiveProvider(list: ProviderStatus[]): ProviderStatus | null {
  const enabledList = list.filter((p) => p.is_enabled);
  return enabledList.find((p) => p.is_active) ?? enabledList.at(0) ?? null;
}

export function notifyProvidersChanged(sourceToken = MADE_ELSEWHERE): void {
  window.dispatchEvent(new CustomEvent(PROVIDERS_CHANGED_EVENT, { detail: sourceToken }));
}

export interface UseProvidersConfigOptions {
  enabled?: boolean;
  showMessage?: ShowMessage;
  onActiveProviderChanged?: (provider: ProviderStatus | null, forceReload: boolean) => void;
  /** Called when what is cached of one provider is out of date, or of all of them (`null`). */
  onProviderCacheReset?: (providerId: string | null) => void;
}

interface AttemptOptions {
  /** A sign-in form or setting waits for it: `isSubmittingAuth`. */
  busy?: boolean;
  /** Also shows the error as a message, for actions without a form that would show it. */
  toast?: boolean;
  /** Errors that are not worth showing. */
  isExpected?: (message: string) => boolean;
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
  const [activeProviderId, setActiveProviderId] = useState(() => pickActiveProvider(providers)?.id);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [instanceToken] = useState(() => nextInstanceToken++);

  const enabledProviders = useMemo(() => providers.filter((p) => p.is_enabled), [providers]);
  const activeProvider =
    enabledProviders.find((p) => p.id === activeProviderId) ?? pickActiveProvider(enabledProviders);

  const refreshCacheStats = useCallback(
    () => getSearchCacheStats().then(cacheStatsStore.set, logFailure('Failed to read the cache size')),
    [],
  );

  const showProviders = (list: ProviderStatus[]) => {
    providersStore.set(list);
    const active = pickActiveProvider(list);
    setActiveProviderId(active?.id);
    onActiveProviderChanged?.(active, false);
  };

  const refreshProviders = useStableCallback(async () => {
    setIsLoadingProviders(true);
    // These fill in on their own: the tool version probes are slow and must not hold the list back.
    void refreshCacheStats();
    void getToolsStatus().then(toolsStatusStore.set, logFailure('Failed to read the external tools status'));
    void getYouTubeStreamQuality().then(youtubeQualityStore.set, logFailure('Failed to read the stream quality'));
    try {
      showProviders(await listSearchProviders());
    } catch (e: unknown) {
      showMessage?.(errorMessage(e), true);
    } finally {
      setIsLoadingProviders(false);
    }
  });

  useEffect(() => {
    if (enabled) void refreshProviders();
  }, [enabled, refreshProviders]);

  useWindowEvent(
    PROVIDERS_CHANGED_EVENT,
    ({ detail: source }) => {
      if (source !== instanceToken) void refreshProviders();
    },
    { enabled },
  );

  /** Runs a change; an error stays in `authError`, and the answer is `null`. */
  const attempt = async <T,>(
    change: () => Promise<T>,
    { busy = false, toast = false, isExpected }: AttemptOptions = {},
  ): Promise<T | null> => {
    setAuthError(null);
    if (busy) setIsSubmittingAuth(true);
    try {
      return await change();
    } catch (e: unknown) {
      const message = errorMessage(e);
      if (!isExpected?.(message)) setAuthError(message);
      if (toast) showMessage?.(message, true);
      return null;
    } finally {
      if (busy) setIsSubmittingAuth(false);
    }
  };

  const showActivated = (updated: ProviderStatus, forceReload: boolean) => {
    onProviderCacheReset?.(updated.id);
    providersStore.set(
      (prev) => prev?.map((p) => (p.id === updated.id ? updated : { ...p, is_active: false })) ?? null,
    );
    setActiveProviderId(updated.id);
    onActiveProviderChanged?.(updated, forceReload);
    notifyProvidersChanged(instanceToken);
  };

  /** Signs in to a provider, which also makes it the active one. */
  const signIn = async (connect: () => Promise<ProviderStatus>, options?: AttemptOptions): Promise<boolean> => {
    const updated = await attempt(connect, { busy: true, ...options });
    if (updated) showActivated(updated, true);
    return updated !== null;
  };

  const selectProvider = useStableCallback(async (providerId: string): Promise<void> => {
    const updated = await attempt(() => setActiveSearchProvider(providerId), { toast: true });
    if (updated) showActivated(updated, false);
  });

  const toggleProviderEnabled = useStableCallback(
    async (providerId: string, nextEnabled: boolean): Promise<ProviderStatus[] | null> => {
      const list = await attempt(() => setSearchProviderEnabled(providerId, nextEnabled), { toast: true });
      if (!list) return null;
      showProviders(list);
      notifyProvidersChanged(instanceToken);
      return list;
    },
  );

  const configureNavidrome = useStableCallback((serverUrl: string, username: string, password: string) =>
    signIn(() => configureNavidromeProvider(serverUrl, username, password)),
  );
  const configureJellyfin = useStableCallback((serverUrl: string, username: string, password: string) =>
    signIn(() => configureJellyfinProvider(serverUrl, username, password)),
  );
  const signInYouTube = useStableCallback((cookie: string) => signIn(() => signInYouTubeProvider(cookie)));
  const importYouTubeFromBrowser = useStableCallback((options?: { quietNoSession?: boolean }) =>
    signIn(importYouTubeBrowserCookies, {
      isExpected: (message) =>
        options?.quietNoSession === true && message.includes('No active YouTube Music session'),
    }),
  );

  const openYouTubeBrowserAuth = useStableCallback(
    async (): Promise<boolean> => (await attempt(() => openYouTubeAuthBrowser().then(() => true))) ?? false,
  );

  useTauriEvent<ProviderStatus>(
    'auralune://provider-auth-updated',
    (updated) => {
      setAuthError(null);
      showActivated(updated, true);
    },
    enabled,
  );

  const updateYouTubeQuality = useStableCallback(async (quality: YouTubeStreamQuality): Promise<boolean> => {
    youtubeQualityStore.set(quality);
    try {
      await setYouTubeStreamQuality(quality);
      notifyProvidersChanged(instanceToken);
      return true;
    } catch (e: unknown) {
      youtubeQualityStore.set(youtubeQuality);
      showMessage?.(errorMessage(e), true);
      return false;
    }
  });

  const updateCacheSettings = useStableCallback(
    async (cacheEnabled: boolean, maxCacheMb: number): Promise<ProviderCacheStats | null> => {
      const stats = await attempt(() => updateSearchCacheSettings(cacheEnabled, maxCacheMb), {
        busy: true,
        toast: true,
      });
      if (!stats) return null;
      cacheStatsStore.set(stats);
      notifyProvidersChanged(instanceToken);
      return stats;
    },
  );

  /** Answers how many bytes were freed, or `null` when it failed. */
  const clearStreamCache = useStableCallback(async (): Promise<number | null> => {
    const freed = await attempt(clearSearchStreamCache, { toast: true });
    if (freed === null) return null;
    onProviderCacheReset?.(null);
    await refreshCacheStats();
    notifyProvidersChanged(instanceToken);
    return freed;
  });

  const signOutProvider = useStableCallback(async (providerId: string): Promise<boolean> => {
    const updated = await attempt(() => signOutSearchProvider(providerId), { busy: true });
    if (!updated) return false;
    onProviderCacheReset?.(providerId);
    providersStore.set((prev) => prev?.map((p) => (p.id === providerId ? updated : p)) ?? null);
    if (activeProvider?.id === providerId) onActiveProviderChanged?.(updated, true);
    notifyProvidersChanged(instanceToken);
    return true;
  });

  const switchToGuestMode = useStableCallback(async () => {
    const findYouTube = (list: ProviderStatus[] | null) => list?.find((p) => p.id === 'youtube');
    let youtube = findYouTube(providers);
    if (youtube && !youtube.is_enabled) {
      youtube = findYouTube(await toggleProviderEnabled('youtube', true)) ?? youtube;
    }
    // Selecting would clear the error, and the listener would think they are a guest.
    if (youtube?.auth_status.kind === 'signed_in' && !(await signOutProvider('youtube'))) return;
    await selectProvider('youtube');
  });

  // A background auto-update changed the tools: refresh the status line and the YouTube limitation.
  useToolsUpdated(enabled, () => void refreshProviders());

  return useShallowMemo({
    providers,
    hasLoadedProviders: storedProviders !== null,
    enabledProviders,
    activeProvider,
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
  });
}
