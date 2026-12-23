import type { AlbumRecord, AlbumWithStatsRecord, TrackRecord } from '../types/library';
import { albumYearSortValue, buildAlbumMinYearMap, compareOptionalNumber } from '../views/library/sections/albumModel';
import { normalizeStr } from '../utils/textNormalize';
import type { AlbumCoverFilter, AlbumSortField } from './libraryListTypes';
import type { AlbumTextMeta } from './localTrackListModel';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Only albums without stored totals need the songs to be sorted. */
export function albumOrderNeedsTracks(albums: AlbumRecord[], sortField: AlbumSortField): boolean {
  if (albums.length === 0) return false;
  if (sortField === 'tracks' || sortField === 'duration') return !('track_count' in albums[0]);
  return sortField === 'year' && !('min_year' in albums[0]);
}

export function listAlbums(
  albums: Array<AlbumRecord | AlbumWithStatsRecord>,
  /** The songs, only when `albumOrderNeedsTracks` says so. */
  albumOrderTracks: TrackRecord[],
  albumTextById: Map<number, AlbumTextMeta>,
  { search, albumCoverFilter, albumSortField, albumSortOrder }: {
    search: string;
    albumCoverFilter: AlbumCoverFilter;
    albumSortField: AlbumSortField;
    albumSortOrder: 'asc' | 'desc';
  },
): Array<AlbumRecord | AlbumWithStatsRecord> {
  const q = normalizeStr(search.trim());
  const list = albums.filter((a) => {
    if (albumCoverFilter === 'with-cover' && !a.cover_path) return false;
    if (albumCoverFilter === 'missing-cover' && a.cover_path) return false;
    if (!q) return true;
    const meta = albumTextById.get(a.id);
    const title = meta?.titleNorm ?? normalizeStr(a.title);
    const artist = meta?.albumArtistNorm ?? normalizeStr(a.album_artist);
    return title.includes(q) || artist.includes(q);
  });

  const albumMetaMap = new Map<number, { count: number; duration: number }>();
  if (albumSortField === 'tracks' || albumSortField === 'duration') {
    const hasPrecomputedStats = albums.length > 0 && 'track_count' in albums[0];
    if (hasPrecomputedStats) {
      for (const a of albums as AlbumWithStatsRecord[]) {
        albumMetaMap.set(a.id, { count: a.track_count, duration: a.duration_ms });
      }
    } else {
      for (const t of albumOrderTracks) {
        if (t.album_id != null) {
          const cur = albumMetaMap.get(t.album_id) || { count: 0, duration: 0 };
          cur.count += 1;
          cur.duration += t.duration_ms || 0;
          albumMetaMap.set(t.album_id, cur);
        }
      }
    }
  }
  const albumMinYearMap =
    albumSortField === 'year'
      ? (() => {
          if (albums.length > 0 && 'min_year' in albums[0]) {
            const m = new Map<number, number>();
            for (const a of albums as AlbumWithStatsRecord[]) {
              if (a.min_year != null && a.min_year > 0) m.set(a.id, a.min_year);
            }
            return m;
          }
          return buildAlbumMinYearMap(albumOrderTracks);
        })()
      : null;

  list.sort((a, b) => {
    if (albumSortField === 'year' && albumMinYearMap) {
      return compareOptionalNumber(
        albumYearSortValue(a, albumMinYearMap),
        albumYearSortValue(b, albumMinYearMap),
        albumSortOrder,
      );
    }
    let cmp = 0;
    if (albumSortField === 'title') {
      cmp = collator.compare(a.title || '', b.title || '');
    } else if (albumSortField === 'artist') {
      cmp = collator.compare(a.album_artist || '', b.album_artist || '');
    } else if (albumSortField === 'tracks') {
      const aCount = albumMetaMap.get(a.id)?.count || 0;
      const bCount = albumMetaMap.get(b.id)?.count || 0;
      cmp = aCount - bCount;
    } else if (albumSortField === 'duration') {
      const aDur = albumMetaMap.get(a.id)?.duration || 0;
      const bDur = albumMetaMap.get(b.id)?.duration || 0;
      cmp = aDur - bDur;
    }
    return albumSortOrder === 'asc' ? cmp : -cmp;
  });
  return list;
}
