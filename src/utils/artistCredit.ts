import type { ArtistIndexEntry } from '../types/library';

/**
 * The artist to open for a track: among the artists the index credits as primary, the one
 * named first in the track's artist tag. Falls back to the tag itself.
 */
export function pickPrimaryArtist(index: ArtistIndexEntry[], trackId: number, tag: string): string {
  const haystack = tag.toLocaleLowerCase();
  const position = (name: string) => {
    const at = haystack.indexOf(name.toLocaleLowerCase());
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  const credited = index.filter((entry) => entry.primary_track_ids.includes(trackId));
  credited.sort((a, b) => position(a.name) - position(b.name));
  return credited[0]?.name ?? tag;
}
