import type { AlbumRecord } from '../types/library';
import { normalizeStr } from './textNormalize';

/** Albums by title and album artist, for songs that only name their album as text. */
export type AlbumLookup = ReadonlyMap<string, AlbumRecord>;

const lookupKey = (title: string, artist: string) => `${normalizeStr(title.trim())}\0${normalizeStr(artist.trim())}`;

/** Every library change makes a new album list, so one index per list serves all its readers. */
function indexedOnce<A extends object, R>(build: (albums: A) => R): (albums: A) => R {
  const indexes = new WeakMap<A, R>();
  return (albums) => {
    const known = indexes.get(albums);
    if (known !== undefined) return known;
    const index = build(albums);
    indexes.set(albums, index);
    return index;
  };
}

export const albumsById = indexedOnce(
  (albums: readonly AlbumRecord[]): ReadonlyMap<number, AlbumRecord> => new Map(albums.map((album) => [album.id, album])),
);

export const albumsByName = indexedOnce((albums: readonly AlbumRecord[]): AlbumLookup => {
  const lookup = new Map<string, AlbumRecord>();
  for (const album of albums) {
    const key = lookupKey(album.title, album.album_artist);
    if (!lookup.has(key)) lookup.set(key, album);
  }
  return lookup;
});

/** Needs both names: the title alone would match an album of another artist. */
export function findAlbum(lookup: AlbumLookup, title: string | null | undefined, artist: string | null | undefined): AlbumRecord | null {
  if (!title?.trim() || !artist?.trim()) return null;
  return lookup.get(lookupKey(title, artist)) ?? null;
}
