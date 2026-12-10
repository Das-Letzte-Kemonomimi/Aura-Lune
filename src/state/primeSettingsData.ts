import { getSearchCacheStats, getYouTubeStreamQuality, listSearchProviders } from '../api/search';
import { getToolsStatus } from '../api/tools';
import { cacheStatsStore, providersStore, toolsStatusStore, youtubeQualityStore } from './settingsData';
import type { SnapshotStore } from './snapshotStore';

async function fill<T>(store: SnapshotStore<T | null>, load: () => Promise<T>): Promise<void> {
  const value = await load();
  // A view that opened meanwhile has loaded something at least as new.
  if (value != null && store.get() === null) store.set(value);
}

/**
 * Loads the data of the Providers and External tools tabs ahead of time, so they open complete.
 * The tools status runs `yt-dlp --version` and `deno --version`, which takes a moment. Failures are
 * ignored: each tab loads its own data again when it opens.
 */
export async function primeSettingsData(): Promise<void> {
  await Promise.allSettled([
    fill(providersStore, listSearchProviders),
    fill(cacheStatsStore, getSearchCacheStats),
    fill(youtubeQualityStore, getYouTubeStreamQuality),
    fill(toolsStatusStore, getToolsStatus),
  ]);
}
