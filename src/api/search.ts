import { invoke } from './ipc';
import { getSetting } from './settings';
import type { AlbumPlaybackBehavior } from '../types/playback';
import type {
  BrowseCategory,
  BrowseSection,
  CatalogItem,
  CatalogItemKind,
  CollectionDetail,
  ProviderCacheStats,
  ProviderStatus,
  ProviderTrackMeta,
  QueueInsertMode,
  SearchResults,
  YouTubeStreamQuality,
} from '../types/integrations';
import type { QueueItem, QueueMutationAck } from '../types/queue';

export function listSearchProviders(): Promise<ProviderStatus[]> {
  return invoke<ProviderStatus[]>('search_providers_list');
}

export function setActiveSearchProvider(providerId: string): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_set_active_provider', { providerId });
}

export function setSearchProviderEnabled(
  providerId: string,
  enabled: boolean,
): Promise<ProviderStatus[]> {
  return invoke<ProviderStatus[]>('search_set_provider_enabled', { providerId, enabled });
}

export function browseSearchCategories(providerId: string): Promise<BrowseCategory[]> {
  return invoke<BrowseCategory[]>('search_browse_categories', { providerId });
}

export function fetchSearchCategoryCovers(
  providerId: string,
  categories: BrowseCategory[],
): Promise<Record<string, string>> {
  return invoke<Record<string, string>>('search_fetch_category_covers', {
    providerId,
    categories,
  });
}

export function browseSearchCategoryDetail(
  providerId: string,
  categoryId: string,
  params?: string | null,
): Promise<BrowseSection[]> {
  return invoke<BrowseSection[]>('search_browse_category_detail', {
    providerId,
    categoryId,
    params: params ?? null,
  });
}

/** Texts to search for that complete what is being typed; none when the source offers none. */
export function suggestSearches(providerId: string, query: string): Promise<string[]> {
  return invoke<string[]>('search_suggest', { providerId, query });
}

export function querySearchProvider(
  providerId: string,
  query: string,
  kind?: CatalogItemKind | null,
  limit?: number,
  cursor?: string | null,
): Promise<SearchResults> {
  return invoke<SearchResults>('search_query', {
    providerId,
    query,
    kind: kind ?? null,
    limit: limit ?? null,
    cursor: cursor ?? null,
  });
}

export function getSearchCollection(
  providerId: string,
  kind: CatalogItemKind,
  itemId: string,
  params?: string | null,
): Promise<CollectionDetail> {
  return invoke<CollectionDetail>('search_get_collection', {
    providerId,
    kind,
    itemId,
    params: params ?? null,
  });
}

export function playSearchItems(
  items: CatalogItem[],
  startIndex?: number,
  mode: AlbumPlaybackBehavior = 'replace',
): Promise<QueueItem | null> {
  return invoke<QueueItem | null>('search_play_items', {
    items,
    startIndex: startIndex ?? 0,
    mode,
  });
}

export function queueSearchItems(
  items: CatalogItem[],
  mode: QueueInsertMode,
): Promise<QueueMutationAck> {
  return invoke<QueueMutationAck>('search_queue_items', { items, mode });
}

export function configureNavidromeProvider(
  serverUrl: string,
  username: string,
  password: string,
): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_configure_navidrome', {
    serverUrl,
    username,
    password,
  });
}

export function configureJellyfinProvider(
  serverUrl: string,
  username: string,
  password: string,
): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_configure_jellyfin', {
    serverUrl,
    username,
    password,
  });
}

export function signInYouTubeProvider(cookie: string): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_sign_in_youtube', { cookie });
}

export function openYouTubeAuthBrowser(): Promise<void> {
  return invoke<void>('search_open_youtube_auth_browser');
}

export function importYouTubeBrowserCookies(): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_import_youtube_browser_cookies');
}

export function getSearchUserLibrary(providerId: string): Promise<BrowseSection[]> {
  return invoke<BrowseSection[]>('search_get_user_library', { providerId });
}

export function clearSearchStreamCache(): Promise<number> {
  return invoke<number>('search_clear_stream_cache');
}

export function signOutSearchProvider(providerId: string): Promise<ProviderStatus> {
  return invoke<ProviderStatus>('search_provider_sign_out', { providerId });
}

export function getSearchCacheStats(): Promise<ProviderCacheStats> {
  return invoke<ProviderCacheStats>('search_get_cache_stats');
}

export function updateSearchCacheSettings(
  cacheEnabled: boolean,
  maxCacheMb: number,
): Promise<ProviderCacheStats> {
  return invoke<ProviderCacheStats>('search_update_cache_settings', {
    cacheEnabled,
    maxCacheMb,
  });
}

const YOUTUBE_STREAM_QUALITIES: readonly YouTubeStreamQuality[] = ['best', 'balanced', 'data_saver'];

/** Reads the stored YouTube stream quality; a missing or unknown value means `best`. */
export async function getYouTubeStreamQuality(): Promise<YouTubeStreamQuality> {
  const raw = await getSetting('youtube_stream_quality');
  return YOUTUBE_STREAM_QUALITIES.find((q) => q === raw) ?? 'best';
}

/** Stores the YouTube stream quality; the backend rebuilds the providers to apply it. */
export function setYouTubeStreamQuality(quality: YouTubeStreamQuality): Promise<void> {
  return invoke<void>('search_set_youtube_quality', { quality });
}

export function getQueueProviderMeta(
  uris: string[],
): Promise<Record<string, ProviderTrackMeta>> {
  return invoke<Record<string, ProviderTrackMeta>>('search_get_queue_provider_meta', { uris });
}
