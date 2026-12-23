import { useDeferredValue, useMemo } from 'react';
import type { AlbumRecord, ArtistIndexEntry, TrackRecord } from '../types/library';
import type { ArtistLibraryItem } from '../views/library/LibraryView';
import { normalizeStr } from '../utils/textNormalize';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export interface UseArtistsIndexOptions {
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  search: string;
  unknownArtist: string;
  enabled: boolean;
  /**
   * Canonical artists from `get_artist_index`. Without it (still loading, or the call failed)
   * tracks are grouped by their raw artist tag.
   */
  artistIndex?: ArtistIndexEntry[] | null;
}

const newItem = (name: string): ArtistLibraryItem => ({
  name,
  tracks: [],
  otherTracks: [],
  albumIds: new Set<number>(),
  totalDurationMs: 0,
  totalPlays: 0,
  sampleCover: null,
});

/** Adds one track to an artist; only own (primary) tracks count towards albums, time and plays. */
function addTrack(item: ArtistLibraryItem, track: TrackRecord, primary: boolean, albumById: Map<number, AlbumRecord>) {
  (primary ? item.tracks : item.otherTracks).push(track);
  if (track.album_id != null && !item.sampleCover) {
    const album = albumById.get(track.album_id);
    if (album?.cover_path) item.sampleCover = album.cover_path;
  }
  if (!primary) return;
  if (track.album_id != null) item.albumIds.add(track.album_id);
  item.totalDurationMs += track.duration_ms || 0;
  item.totalPlays += track.play_count || 0;
}

/** Canonical grouping; tracks without any artist credit fall back to their raw tag. */
function groupByIndex(
  index: ArtistIndexEntry[],
  tracks: TrackRecord[],
  albumById: Map<number, AlbumRecord>,
  unknownArtist: string,
): ArtistLibraryItem[] {
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const credited = new Set<number>();
  const byName = new Map<string, ArtistLibraryItem>();
  for (const entry of index) {
    const item = byName.get(entry.name) ?? newItem(entry.name);
    for (const id of entry.primary_track_ids) {
      const track = trackById.get(id);
      if (!track) continue;
      credited.add(id);
      addTrack(item, track, true, albumById);
    }
    for (const id of entry.other_track_ids) {
      const track = trackById.get(id);
      if (track) addTrack(item, track, false, albumById);
    }
    if (item.tracks.length > 0 || item.otherTracks.length > 0) byName.set(entry.name, item);
  }
  for (const track of tracks) {
    if (credited.has(track.id)) continue;
    const name = track.artist || unknownArtist;
    const item = byName.get(name) ?? newItem(name);
    addTrack(item, track, true, albumById);
    byName.set(name, item);
  }
  return Array.from(byName.values());
}

/** Raw grouping by the track's artist tag. */
function groupByTag(tracks: TrackRecord[], albumById: Map<number, AlbumRecord>, unknownArtist: string): ArtistLibraryItem[] {
  const byName = new Map<string, ArtistLibraryItem>();
  for (const track of tracks) {
    const name = track.artist || unknownArtist;
    const item = byName.get(name) ?? newItem(name);
    addTrack(item, track, true, albumById);
    byName.set(name, item);
  }
  return Array.from(byName.values());
}

/**
 * Lazily groups library tracks by artist and filters by the search query using a single
 * `albumById` lookup map. Skips all work when the Artists sub-view is not active.
 */
export function useArtistsIndex({
  tracks,
  albums,
  search,
  unknownArtist,
  enabled,
  artistIndex,
}: UseArtistsIndexOptions): ArtistLibraryItem[] {
  const deferredSearch = useDeferredValue(search);

  const albumById = useMemo(() => {
    if (!enabled) return new Map<number, AlbumRecord>();
    return new Map(albums.map((a) => [a.id, a]));
  }, [albums, enabled]);

  const artistGroups = useMemo(() => {
    if (!enabled) return [];
    const list = artistIndex
      ? groupByIndex(artistIndex, tracks, albumById, unknownArtist)
      : groupByTag(tracks, albumById, unknownArtist);
    list.sort((a, b) => collator.compare(a.name, b.name));
    return list;
  }, [albumById, artistIndex, enabled, tracks, unknownArtist]);

  return useMemo(() => {
    if (!enabled) return [];
    const raw = deferredSearch.trim();
    if (!raw) return artistGroups;
    const q = normalizeStr(raw);
    return artistGroups.filter((a) => normalizeStr(a.name).includes(q));
  }, [artistGroups, deferredSearch, enabled]);
}

/** Number of artists the Artists view would list without a search (same rules as the grouping). */
export function countArtists(tracks: TrackRecord[], unknownArtist: string, artistIndex?: ArtistIndexEntry[] | null): number {
  const names = new Set<string>();
  const credited = new Set<number>();
  const present = new Set(tracks.map((t) => t.id));
  for (const entry of artistIndex ?? []) {
    let listed = false;
    for (const id of entry.primary_track_ids) {
      if (!present.has(id)) continue;
      credited.add(id);
      listed = true;
    }
    listed ||= entry.other_track_ids.some((id) => present.has(id));
    if (listed) names.add(entry.name);
  }
  for (const track of tracks) {
    if (!credited.has(track.id)) names.add(track.artist || unknownArtist);
  }
  return names.size;
}
