import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { TrackChordsData } from '../../types/analysis';
import type { ChordCell } from '../../utils/chordChart';

/** The chords of one track: stored ones, or a new analysis. Mount it again for another track. */
export function useTrackChords(trackId: number | undefined, trackPath: string | undefined) {
  const [data, setData] = useState<TrackChordsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (forceRecompute: boolean) => {
      if (!trackPath) return;
      setLoading(true);
      setError(null);
      try {
        setData(
          await invoke<TrackChordsData>('detect_track_chords', {
            path: trackPath,
            trackId: trackId ?? null,
            forceRecompute,
          }),
        );
      } catch (e: unknown) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [trackId, trackPath],
  );
  useEffect(() => void load(false), [load]);

  /** Renames all merged detections of a chord in its bar. */
  const rename = async (cell: ChordCell, chord: string) => {
    if (!data || !trackId) return;
    const edited = { ...data, chords: data.chords.map((c, i) => (cell.idxs.includes(i) ? { ...c, chord } : c)) };
    setData(edited);
    setError(null);
    try {
      await invoke('save_chord_overrides', { trackId, overridesJson: JSON.stringify(edited.chords) });
      // The stored chords also have the quality of the new name, which colours them.
      const stored = await invoke<TrackChordsData | null>('get_cached_chords', { trackId });
      setData((shown) => (shown === edited && stored ? stored : shown));
    } catch (e: unknown) {
      // Back to the stored name, so the chart never shows a change that was not kept.
      setData((shown) => (shown === edited ? data : shown));
      setError(errorMessage(e));
    }
  };

  return { data, loading, error, recompute: () => void load(true), rename, reportError: setError };
}
