/**
 * Last known data behind Settings → Providers and Settings → External tools. `null` means it has
 * not been loaded yet. `primeSettingsData` fills these shortly after start-up.
 */
import { createSnapshotStore } from './snapshotStore';
import type { ProviderCacheStats, ProviderStatus, YouTubeStreamQuality } from '../types/integrations';
import type { ExternalToolsStatus } from '../types/tools';
import type { AiModelInfo } from '../types/analysis';

export const providersStore = createSnapshotStore<ProviderStatus[] | null>(null);
export const cacheStatsStore = createSnapshotStore<ProviderCacheStats | null>(null);
export const youtubeQualityStore = createSnapshotStore<YouTubeStreamQuality | null>(null);
export const toolsStatusStore = createSnapshotStore<ExternalToolsStatus | null>(null);
export const aiModelsStore = createSnapshotStore<AiModelInfo[] | null>(null);
/** Progress (0–1) of the model downloads under way, by model id. */
export const modelDownloadsStore = createSnapshotStore<Record<string, number>>({});
/** The model Settings → External tools should scroll to when it next shows. */
export const modelFocusStore = createSnapshotStore<string | null>(null);

/** Test helper: forget everything. */
export function resetSettingsData(): void {
  providersStore.reset();
  cacheStatsStore.reset();
  youtubeQualityStore.reset();
  toolsStatusStore.reset();
  aiModelsStore.reset();
  modelDownloadsStore.reset();
  modelFocusStore.reset();
}
