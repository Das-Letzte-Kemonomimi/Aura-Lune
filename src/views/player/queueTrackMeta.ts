import type { AlbumRecord, TrackRecord } from '../../types/player';
import type { ProviderTrackMeta } from '../../types/integrations';
import type { QueueItem } from '../../types/queue';
import { encodeProviderSegment, parseProviderUri, type ParsedProviderUri } from '../../utils/providerUri';
import { albumsById, albumsByName, findAlbum, type AlbumLookup } from '../../utils/albumLookup';
import { buildMediaUrl } from '../../utils/mediaUrl';
import { trackCoverUrl } from '../../utils/trackCover';

/** Library data shown next to a queue item (cover, format, quality). */
export interface QueueTrackMeta {
  track: TrackRecord | undefined;
  album: AlbumRecord | null | undefined;
  /** As the library knows it, else as the provider or the queue item says. */
  albumTitle: string | null;
  cover: string | null;
  format: string;
  sampleRate: number | undefined;
  bitDepth: number | null | undefined;
}

const PROVIDER_BADGE_PREFIX: Partial<Record<string, string>> = {
  youtube: 'YT',
  navidrome: 'ND',
  jellyfin: 'JF',
};

/** No row of the database has this id. */
const NO_ID = -1;

/** Indexed track and album lookup maps built once per tracks/albums change. */
export interface QueueTrackLookup {
  trackById: Map<number, TrackRecord>;
  trackByPath: Map<string, TrackRecord>;
  albumById: ReadonlyMap<number, AlbumRecord>;
  albumByName: AlbumLookup;
}

/** Builds O(1) lookup maps for queue row metadata resolution. */
export function buildQueueTrackLookup(tracks: TrackRecord[], albums: AlbumRecord[]): QueueTrackLookup {
  return {
    trackById: new Map(tracks.map((t) => [t.id, t])),
    trackByPath: new Map(tracks.map((t) => [t.path, t])),
    albumById: albumsById(albums),
    albumByName: albumsByName(albums),
  };
}

/** A song of a streaming provider: what the provider told about it, else a plain "YT - STREAM" label. */
function resolveProviderMeta(
  item: QueueItem,
  { providerId, kind, externalId }: ParsedProviderUri,
  lookup: QueueTrackLookup,
  provided: ProviderTrackMeta | undefined,
): QueueTrackMeta {
  const albumTitle = provided?.album ?? item.album;
  const album = findAlbum(lookup.albumByName, albumTitle, provided?.artist ?? item.artist);
  const youTubeCover =
    providerId === 'youtube' && kind === 'track'
      ? buildMediaUrl(`/provider-cover/youtube/${encodeProviderSegment(externalId)}`)
      : null;
  return {
    track: undefined,
    album,
    albumTitle: album?.title || albumTitle,
    cover: provided?.cover_url || youTubeCover || album?.cover_path || null,
    format: provided?.quality_label || `${PROVIDER_BADGE_PREFIX[providerId.toLowerCase()] ?? providerId.toUpperCase()} - STREAM`,
    sampleRate: provided?.sample_rate_hz ?? undefined,
    bitDepth: undefined,
  };
}

const fileFormat = (uri: string) => uri.split('.').pop()?.toUpperCase() || 'AUDIO';

/** Matches a queue item using pre-built O(1) track, album, and provider metadata maps. */
export function resolveQueueTrackMetaFromLookup(
  item: QueueItem,
  lookup: QueueTrackLookup,
  providerMetaByUri?: Partial<Record<string, ProviderTrackMeta>>,
): QueueTrackMeta {
  const provider = parseProviderUri(item.uri);
  if (provider) return resolveProviderMeta(item, provider, lookup, providerMetaByUri?.[item.uri]);

  const track = lookup.trackById.get(item.track_id ?? NO_ID) ?? lookup.trackByPath.get(item.uri);
  const album =
    lookup.albumById.get(track?.album_id ?? NO_ID) ??
    findAlbum(lookup.albumByName, item.album, track?.album_artist || item.artist);
  return {
    track,
    album,
    albumTitle: album?.title || item.album,
    cover: track ? trackCoverUrl(track, album) : album?.cover_path || null,
    format: track?.format || fileFormat(item.uri),
    sampleRate: track?.sample_rate,
    bitDepth: track?.bit_depth,
  };
}
