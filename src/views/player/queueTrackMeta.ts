import type { AlbumRecord, TrackRecord } from '../../types/player';
import type { ProviderTrackMeta } from '../../types/integrations';
import type { QueueItem } from '../../types/queue';
import { encodeProviderSegment, parseProviderUri } from '../../utils/providerUri';
import { buildMediaUrl } from '../../utils/mediaUrl';

/** Library data shown next to a queue item (cover, format, quality). */
export interface QueueTrackMeta {
  track: TrackRecord | undefined;
  album: AlbumRecord | null | undefined;
  albumTitle?: string | null;
  cover: string | null;
  format: string;
  sampleRate: number | undefined;
  bitDepth: number | null | undefined;
}

const PROVIDER_BADGE_PREFIX: Record<string, string> = {
  youtube: 'YT',
  navidrome: 'ND',
  jellyfin: 'JF',
};

/** Indexed track and album lookup maps built once per tracks/albums change. */
export interface QueueTrackLookup {
  trackById: Map<number, TrackRecord>;
  trackByPath: Map<string, TrackRecord>;
  albumById: Map<number, AlbumRecord>;
  albumByLowerTitle: Map<string, AlbumRecord>;
}

/** Builds O(1) lookup maps for queue row metadata resolution. */
export function buildQueueTrackLookup(tracks: TrackRecord[], albums: AlbumRecord[]): QueueTrackLookup {
  const trackById = new Map<number, TrackRecord>();
  const trackByPath = new Map<string, TrackRecord>();
  for (const t of tracks) {
    trackById.set(t.id, t);
    trackByPath.set(t.path, t);
  }
  const albumById = new Map<number, AlbumRecord>();
  const albumByLowerTitle = new Map<string, AlbumRecord>();
  for (const a of albums) {
    albumById.set(a.id, a);
    const titleKey = a.title.trim().toLowerCase();
    if (!albumByLowerTitle.has(titleKey)) {
      albumByLowerTitle.set(titleKey, a);
    }
  }
  return { trackById, trackByPath, albumById, albumByLowerTitle };
}

/** Matches a queue item using pre-built O(1) track, album, and provider metadata maps. */
export function resolveQueueTrackMetaFromLookup(
  item: QueueItem,
  lookup: QueueTrackLookup,
  providerMetaByUri?: Record<string, ProviderTrackMeta>,
): QueueTrackMeta {
  const parsedProvider = parseProviderUri(item.uri);
  if (parsedProvider) {
    const { providerId, kind, externalId } = parsedProvider;
    const pMeta = providerMetaByUri?.[item.uri];
    const prefix = PROVIDER_BADGE_PREFIX[providerId.toLowerCase()] ?? providerId.toUpperCase();
    const ytFallbackCover =
      providerId === 'youtube' && kind === 'track' && externalId
        ? buildMediaUrl(`/provider-cover/youtube/${encodeProviderSegment(externalId)}`)
        : null;
    const albumTitle = pMeta?.album ?? item.album ?? null;
    const album = albumTitle
      ? lookup.albumByLowerTitle.get(albumTitle.trim().toLowerCase()) ?? null
      : null;

    return {
      track: undefined,
      album,
      albumTitle,
      cover: pMeta?.cover_url || ytFallbackCover || album?.cover_path || null,
      format: pMeta?.quality_label || `${prefix} - STREAM`,
      sampleRate: pMeta?.sample_rate_hz ?? undefined,
      bitDepth: undefined,
    };
  }

  const track =
    (item.track_id != null ? lookup.trackById.get(item.track_id) : undefined) ??
    lookup.trackByPath.get(item.uri);
  let album = track && track.album_id != null ? lookup.albumById.get(track.album_id) ?? null : null;
  if (!album && item.album) {
    album = lookup.albumByLowerTitle.get(item.album.trim().toLowerCase()) ?? null;
  }
  const ext = item.uri.split('.').pop()?.toUpperCase() || 'AUDIO';
  return {
    track,
    album,
    cover: album?.cover_path || null,
    format: track?.format || ext,
    sampleRate: track?.sample_rate,
    bitDepth: track?.bit_depth,
  };
}
