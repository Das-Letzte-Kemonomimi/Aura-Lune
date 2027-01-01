import { invoke } from '../api/ipc';
import type { SongCredits } from '../types/credits';
import { useRemote } from './useRemote';

/** Credits of one library track, looked up when first asked for. */
export function useSongCredits(trackId: number) {
  const { data, loading, error, reload } = useRemote(String(trackId), (reloads) =>
    invoke<SongCredits>('get_song_credits', { trackId, refresh: reloads > 0 }),
  );
  /** `lookUpAgain` asks MusicBrainz again instead of using the stored answer. */
  return { loading, credits: data, error, lookUpAgain: reload };
}
