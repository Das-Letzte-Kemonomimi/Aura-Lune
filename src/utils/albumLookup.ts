import type { AlbumRecord } from '../types/library';
import { normalizeStr } from './textNormalize';

/** Albums by title and album artist, for songs that only name their album as text. */
export type AlbumLookup = ReadonlyMap<string, AlbumRecord>;

const lookupKey = (title: string, artist: string) => `${normalizeStr(title.trim())}\0${normalizeStr(artist.trim())}`;

export function buildAlbumLookup(albums: readonly AlbumRecord[]): AlbumLookup {
  const lookup = new Map<string, AlbumRecord>();
  for (const album of albums) {
    const key = lookupKey(album.title, album.album_artist);
    if (!lookup.has(key)) lookup.set(key, album);
  }
  return lookup;
}

/** Needs both names: the title alone would match an album of another artist. */
export function findAlbum(lookup: AlbumLookup, title: string | null | undefined, artist: string | null | undefined): AlbumRecord | null {
  if (!title?.trim() || !artist?.trim()) return null;
  return lookup.get(lookupKey(title, artist)) ?? null;
}
