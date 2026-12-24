import { useEffect, useState } from 'react';
import { invoke } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { ArtistTracks, TrackRecord } from '../types/library';
import { useStableCallback } from './useStableCallback';

const NO_TRACKS: ArtistTracks = { own: [], guest: [] };

/** Reads the tracks of the artist with this `ArtistSummary.name`, each list by disc and track number. */
export async function fetchArtistTracks(name: string): Promise<ArtistTracks> {
  return (await invoke<ArtistTracks | undefined>('get_artist_tracks', { name })) ?? NO_TRACKS;
}

/** Own tracks; an artist with only guest credits plays those instead. */
export const playableTracks = ({ own, guest }: ArtistTracks): TrackRecord[] => (own.length > 0 ? own : guest);

/** The tracks of an open artist, kept up to date. `null` until they are read. */
export function useArtistTracks(name: string, libraryVersion: number | undefined, onError: (e: unknown) => void): ArtistTracks | null {
  const [loaded, setLoaded] = useState<{ name: string; tracks: ArtistTracks } | null>(null);
  const reportError = useStableCallback(onError);

  useEffect(() => {
    let active = true;
    fetchArtistTracks(name)
      .then((tracks) => {
        if (active) setLoaded({ name, tracks });
      })
      .catch((e: unknown) => {
        if (active) reportError(e);
      });
    return () => {
      active = false;
    };
  }, [libraryVersion, name, reportError]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) =>
        setLoaded((prev) => prev && { ...prev, tracks: { own: updater(prev.tracks.own), guest: updater(prev.tracks.guest) } }),
      ),
    [],
  );

  return loaded?.name === name ? loaded.tracks : null;
}
