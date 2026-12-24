import type { AlbumRecord, TrackRecord } from '../types/library';
import { matchesTrackFilters, type TrackFilters } from '../views/library/sections/libraryFilterModel';
import { forgottenGemScore, isForgottenGem, trackComparator, type LibrarySortField } from '../views/library/sections/trackModel';
import { splitTagValues } from '../utils/tagValues';
import { normalizeStr } from '../utils/textNormalize';
import { artistsOf, type ArtistsByTrack } from '../utils/trackArtists';
import type { LibraryFormatFilter, SmartPlaylistFilter } from './libraryListTypes';

// The track list worked out in memory: used until the first page of the database query arrives.

export interface AlbumTextMeta {
  title: string;
  titleNorm: string;
  albumArtist: string;
  albumArtistNorm: string;
  year: number;
}

export interface TrackSearchEntry {
  title: string;
  artist: string;
  albumArtist: string;
  albumTitle: string;
  composer: string;
  path: string;
  formatLower: string;
  combined: string;
}

const albumMetaCache = new WeakMap<AlbumRecord, AlbumTextMeta>();
const searchEntryCache = new WeakMap<TrackRecord, { albumTitleNorm: string; entry: TrackSearchEntry }>();

export function getAlbumMeta(album: AlbumRecord): AlbumTextMeta {
  const cached = albumMetaCache.get(album);
  if (cached) return cached;
  const meta: AlbumTextMeta = {
    title: album.title,
    titleNorm: normalizeStr(album.title),
    albumArtist: album.album_artist,
    albumArtistNorm: normalizeStr(album.album_artist),
    year: album.year ?? 0,
  };
  albumMetaCache.set(album, meta);
  return meta;
}

/** The normalised search text of every track, cached per track and album title. */
export function buildSearchIndex(tracks: TrackRecord[], albumTextById: Map<number, AlbumTextMeta>): TrackSearchEntry[] {
  const out: TrackSearchEntry[] = new Array(tracks.length);
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const albumMeta = t.album_id != null ? albumTextById.get(t.album_id) : undefined;
    const albumTitleNorm = albumMeta?.titleNorm ?? '';
    const cached = searchEntryCache.get(t);
    if (cached && cached.albumTitleNorm === albumTitleNorm) {
      out[i] = cached.entry;
      continue;
    }
    const title = normalizeStr(t.title);
    const artist = normalizeStr(t.artist);
    const albumArtist = normalizeStr(t.album_artist || albumMeta?.albumArtist);
    const composer = normalizeStr(t.composer);
    const path = normalizeStr(t.path);
    const formatLower = (t.format || '').toLowerCase();
    const entry: TrackSearchEntry = {
      title,
      artist,
      albumArtist,
      albumTitle: albumTitleNorm,
      composer,
      path,
      formatLower,
      combined: `${title}\0${artist}\0${albumArtist}\0${albumTitleNorm}\0${composer}\0${path}\0${formatLower}`,
    };
    searchEntryCache.set(t, { albumTitleNorm, entry });
    out[i] = entry;
  }
  return out;
}

/** `artist:`, `album:` … search one field; any other word searches all of them. */
function matchesToken(token: string, indexed: TrackSearchEntry): boolean {
  if (token.startsWith('artist:')) {
    const val = normalizeStr(token.slice(7));
    return indexed.artist.includes(val) || indexed.albumArtist.includes(val);
  }
  if (token.startsWith('album:')) return indexed.albumTitle.includes(normalizeStr(token.slice(6)));
  if (token.startsWith('title:')) return indexed.title.includes(normalizeStr(token.slice(6)));
  if (token.startsWith('composer:')) return indexed.composer.includes(normalizeStr(token.slice(9)));
  if (token.startsWith('format:')) return indexed.formatLower.includes(normalizeStr(token.slice(7)));
  if (token.startsWith('path:')) return indexed.path.includes(normalizeStr(token.slice(5)));
  return indexed.combined.includes(normalizeStr(token));
}

function matchesFormat(track: TrackRecord, formatLower: string, filter: LibraryFormatFilter): boolean {
  if (filter === 'all') return true;
  if (filter !== 'lossless') return formatLower.includes(filter);
  return (
    formatLower.includes('flac') ||
    formatLower.includes('wav') ||
    formatLower.includes('alac') ||
    (track.bit_depth != null && track.bit_depth >= 16)
  );
}

/** The built-in smart collections; saved ones arrive as a rank instead. */
function matchesSmartFilter(track: TrackRecord, filter: SmartPlaylistFilter, nowSeconds: number): boolean {
  switch (filter) {
    case 'favorites':
      return Boolean(track.is_favorite);
    case 'history':
      return Boolean(track.last_played_at);
    case 'top_played':
      return Boolean(track.play_count && track.play_count > 0);
    case 'hires':
      return (track.bit_depth != null && track.bit_depth >= 24) || (track.sample_rate != null && track.sample_rate > 48000);
    case 'forgotten':
      return isForgottenGem(track, nowSeconds);
    case 'high_bpm':
      return Boolean(track.bpm && track.bpm >= 130);
    case 'top_rated':
      return Boolean(track.rating && track.rating >= 4);
    case 'downloaded':
      return track.source === 'ytdlp';
    default:
      return true;
  }
}

function duplicateKey(track: TrackRecord): string {
  if (track.path) return `path:${track.path}`;
  const title = (track.title || '').trim().toLowerCase();
  const artist = (track.artist || '').trim().toLowerCase();
  return `meta:${title}:${artist}:${Math.round((track.duration_ms || 0) / 1000)}`;
}

export interface LocalTrackFilter {
  search: string;
  format: LibraryFormatFilter;
  smart: SmartPlaylistFilter;
  /** Place of each song in the saved smart playlist, if one is open. */
  smartRank: ReadonlyMap<number, number> | null;
  nowSeconds: number;
  facetFormat: string | null;
  facetArtist: string | null;
  artistsByTrack: ArtistsByTrack;
  facetComposer: string | null;
  facetAlbumId: number | null;
  trackFilters: TrackFilters;
  hideDuplicates: boolean;
}

export function filterTracks(
  tracks: TrackRecord[],
  searchIndex: TrackSearchEntry[],
  albumTextById: Map<number, AlbumTextMeta>,
  filter: LocalTrackFilter,
): TrackRecord[] {
  const rawQuery = filter.search.trim();
  const query = normalizeStr(rawQuery);
  const tokens = query && rawQuery.includes(':') ? rawQuery.split(/\s+/).filter(Boolean) : null;
  const seen = filter.hideDuplicates ? new Set<string>() : null;

  return tracks.filter((track, i) => {
    if (seen) {
      const key = duplicateKey(track);
      if (seen.has(key)) return false;
      seen.add(key);
    }
    const indexed = searchIndex[i];
    if (!matchesFormat(track, indexed.formatLower, filter.format)) return false;
    if (filter.smartRank ? !filter.smartRank.has(track.id) : !matchesSmartFilter(track, filter.smart, filter.nowSeconds)) return false;
    if (filter.facetFormat && track.format.toUpperCase() !== filter.facetFormat) return false;
    if (filter.facetArtist && !artistsOf(track, filter.artistsByTrack).includes(filter.facetArtist)) return false;
    if (filter.facetComposer && !splitTagValues(track.composer).includes(filter.facetComposer)) return false;
    if (filter.facetAlbumId !== null && track.album_id !== filter.facetAlbumId) return false;
    const year = track.album_id != null ? albumTextById.get(track.album_id)?.year : null;
    if (!matchesTrackFilters(track, filter.trackFilters, year)) return false;
    return tokens ? tokens.every((token) => matchesToken(token, indexed)) : !query || indexed.combined.includes(query);
  });
}

export function sortTracks(
  filteredTracks: TrackRecord[],
  albumTextById: Map<number, AlbumTextMeta>,
  { sortField, sortOrder, smartPlaylistFilter, smartRank, forgottenNowSeconds }: {
    sortField: LibrarySortField;
    sortOrder: 'asc' | 'desc';
    smartPlaylistFilter: SmartPlaylistFilter;
    smartRank: ReadonlyMap<number, number> | null;
    forgottenNowSeconds: number;
  },
): TrackRecord[] {
  if (sortField === 'default') {
    let baseList = filteredTracks;
    if (smartRank) {
      baseList = [...filteredTracks].sort((a, b) => (smartRank.get(a.id) ?? 0) - (smartRank.get(b.id) ?? 0));
    } else if (smartPlaylistFilter === 'history') {
      baseList = [...filteredTracks].sort((a, b) => (b.last_played_at || 0) - (a.last_played_at || 0));
    } else if (smartPlaylistFilter === 'top_played') {
      baseList = [...filteredTracks].sort((a, b) => (b.play_count || 0) - (a.play_count || 0));
    } else if (smartPlaylistFilter === 'top_rated') {
      baseList = [...filteredTracks].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    } else if (smartPlaylistFilter === 'high_bpm') {
      baseList = [...filteredTracks].sort((a, b) => (b.bpm || 0) - (a.bpm || 0));
    } else if (smartPlaylistFilter === 'forgotten') {
      baseList = [...filteredTracks].sort(
        (a, b) => forgottenGemScore(b, forgottenNowSeconds) - forgottenGemScore(a, forgottenNowSeconds),
      );
    }
    return sortOrder === 'asc' ? baseList : [...baseList].reverse();
  }
  return [...filteredTracks].sort(trackComparator(sortField, sortOrder, (id) => albumTextById.get(id)));
}
