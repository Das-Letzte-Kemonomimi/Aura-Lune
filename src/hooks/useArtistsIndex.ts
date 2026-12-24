import { useDeferredValue, useMemo } from 'react';
import type { AlbumRecord, ArtistSummary } from '../types/library';
import { normalizeStr } from '../utils/textNormalize';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** An artist as the Artists view shows it. */
export interface ArtistLibraryItem {
  /** The backend's name, by which the tracks are read. Empty for tracks that name no artist. */
  key: string;
  name: string;
  /** Tracks credited to the artist as a primary artist. */
  trackCount: number;
  /** Tracks where the artist is featured or credited as a voice actor. */
  guestCount: number;
  albumCount: number;
  totalDurationMs: number;
  totalPlays: number;
  sampleCover: string | null;
}

export interface UseArtistsIndexOptions {
  artists: readonly ArtistSummary[] | null;
  albums: readonly AlbumRecord[];
  search: string;
  unknownArtist: string;
  enabled: boolean;
}

/** The artists that match the search, by name, with their covers. Idle while the Artists view is closed. */
export function useArtistsIndex({ artists, albums, search, unknownArtist, enabled }: UseArtistsIndexOptions): ArtistLibraryItem[] {
  const deferredSearch = useDeferredValue(search);

  const items = useMemo(() => {
    if (!enabled || !artists) return [];
    const coverById = new Map(albums.map((album) => [album.id, album.cover_path]));
    return artists
      .map((artist): ArtistLibraryItem => ({
        key: artist.name,
        name: artist.name || unknownArtist,
        trackCount: artist.track_count,
        guestCount: artist.guest_count,
        albumCount: artist.album_count,
        totalDurationMs: artist.duration_ms,
        totalPlays: artist.play_count,
        sampleCover: (artist.cover_album_id !== null && coverById.get(artist.cover_album_id)) || null,
      }))
      .sort((a, b) => collator.compare(a.name, b.name));
  }, [albums, artists, enabled, unknownArtist]);

  return useMemo(() => {
    const query = normalizeStr(deferredSearch.trim());
    return query ? items.filter((artist) => normalizeStr(artist.name).includes(query)) : items;
  }, [deferredSearch, items]);
}
