import type { AlbumRecord, AlbumWithStatsRecord } from '../types/library';
import { albumYearSortValue, compareOptionalNumber } from '../views/library/sections/albumModel';
import { normalizeStr } from '../utils/textNormalize';
import type { AlbumCoverFilter, AlbumSortField } from './libraryListTypes';

type Album = AlbumRecord | AlbumWithStatsRecord;

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const searchTextCache = new WeakMap<Album, { title: string; artist: string }>();

function searchTextOf(album: Album): { title: string; artist: string } {
  const cached = searchTextCache.get(album);
  if (cached) return cached;
  const text = { title: normalizeStr(album.title), artist: normalizeStr(album.album_artist) };
  searchTextCache.set(album, text);
  return text;
}

function compareAlbums(a: Album, b: Album, field: AlbumSortField): number {
  switch (field) {
    case 'title':
      return collator.compare(a.title || '', b.title || '');
    case 'artist':
      return collator.compare(a.album_artist || '', b.album_artist || '');
    case 'tracks':
      return ('track_count' in a ? a.track_count : 0) - ('track_count' in b ? b.track_count : 0);
    case 'duration':
      return ('duration_ms' in a ? a.duration_ms : 0) - ('duration_ms' in b ? b.duration_ms : 0);
    default:
      return 0;
  }
}

/** The albums that match the search and the cover filter, in the chosen order. */
export function listAlbums(
  albums: Album[],
  { search, albumCoverFilter, albumSortField, albumSortOrder }: {
    search: string;
    albumCoverFilter: AlbumCoverFilter;
    albumSortField: AlbumSortField;
    albumSortOrder: 'asc' | 'desc';
  },
): Album[] {
  const q = normalizeStr(search.trim());
  const list = albums.filter((album) => {
    if (albumCoverFilter === 'with-cover' && !album.cover_path) return false;
    if (albumCoverFilter === 'missing-cover' && (album.cover_path || album.is_placeholder)) return false;
    if (!q) return true;
    const text = searchTextOf(album);
    return text.title.includes(q) || text.artist.includes(q);
  });
  if (albumSortField === 'year') {
    return list.sort((a, b) => compareOptionalNumber(albumYearSortValue(a), albumYearSortValue(b), albumSortOrder));
  }
  const sign = albumSortOrder === 'asc' ? 1 : -1;
  return list.sort((a, b) => sign * compareAlbums(a, b, albumSortField));
}
