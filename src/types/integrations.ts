/** Contracts mirroring `crates/providers` DTOs (`snake_case` serde fields). */

export type ProviderAuthKind =
  | 'guest'
  | 'cookie_session'
  | 'server_credentials';

export type LimitationSeverity = 'info' | 'warning' | 'blocked';

export interface ProviderLimitation {
  severity: LimitationSeverity;
  summary: string;
}

export interface ProviderCapabilities {
  supports_guest: boolean;
  supports_sign_in: boolean;
  requires_account: boolean;
  supports_browse: boolean;
  supports_collections: boolean;
  supports_user_library: boolean;
  supports_seek: boolean;
  auth_kinds: ProviderAuthKind[];
}

export type ProviderAuthStatus =
  | { kind: 'guest'; label: string }
  | { kind: 'signed_in'; account_label: string }
  | { kind: 'signed_out' }
  | { kind: 'error'; message: string };

export interface ProviderStatus {
  id: string;
  display_name: string;
  description: string;
  is_default: boolean;
  is_active: boolean;
  is_enabled: boolean;
  capabilities: ProviderCapabilities;
  auth_status: ProviderAuthStatus;
  limitation: ProviderLimitation | null;
}

export type CatalogItemKind = 'track' | 'album' | 'artist' | 'playlist';

export interface CatalogItem {
  id: string;
  provider_id: string;
  kind: CatalogItemKind;
  title: string;
  subtitle: string | null;
  album: string | null;
  duration_ms: number | null;
  cover_url: string | null;
  explicit: boolean;
  browse_params: string | null;
}

export interface BrowseCategory {
  id: string;
  provider_id: string;
  title: string;
  params: string | null;
  cover_url: string | null;
  section?: string | null;
  accent_color?: string | null;
}

export interface BrowseSection {
  id: string;
  title: string;
  items: CatalogItem[];
}

export interface SearchResults {
  provider_id: string;
  query: string;
  items: CatalogItem[];
}

export interface CollectionDetail {
  id: string;
  provider_id: string;
  kind: CatalogItemKind;
  title: string;
  subtitle: string | null;
  cover_url: string | null;
  tracks: CatalogItem[];
}

export interface ProviderTrackMeta {
  uri: string;
  provider_id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  duration_ms: number | null;
  cover_url: string | null;
  codec: string | null;
  bitrate_kbps: number | null;
  sample_rate_hz: number | null;
  quality_label: string;
  is_cached: boolean;
}

export interface ProviderCacheStats {
  cache_enabled: boolean;
  max_mb: number;
  used_bytes: number;
  cached_tracks: number;
  cached_covers?: number;
  cover_bytes?: number;
}

export type YtDlpBinarySource = 'managed' | 'bundled' | 'system' | 'missing';

export interface YtDlpStatus {
  source: YtDlpBinarySource;
  available: boolean;
  version: string | null;
  executable_path: string | null;
  has_managed_override: boolean;
  js_runtime: string | null;
}

export type QueueInsertMode = 'play_next' | 'append';
