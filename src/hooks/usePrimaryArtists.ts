import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { TrackRecord } from '../types/library';
import type { ArtistsByTrack } from '../utils/trackArtists';

const NO_ARTISTS: ArtistsByTrack = new Map();

/** The primary artists of each given track, for `artistsOf`. Read again whenever the list changes. */
export function usePrimaryArtists(tracks: readonly TrackRecord[]): ArtistsByTrack {
  const [byTrack, setByTrack] = useState<ArtistsByTrack>(NO_ARTISTS);

  useEffect(() => {
    if (tracks.length === 0) {
      setByTrack(NO_ARTISTS);
      return;
    }
    let cancelled = false;
    const trackIds = [...new Set(tracks.map((track) => track.id))];
    invoke<Record<string, string[]> | undefined>('get_primary_artists', { trackIds })
      .then((names) => {
        if (!cancelled) setByTrack(new Map(Object.entries(names ?? {}).map(([id, artists]) => [Number(id), artists])));
      })
      .catch((e: unknown) => console.warn('Failed to load the artists of the playlist:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [tracks]);

  return byTrack;
}
