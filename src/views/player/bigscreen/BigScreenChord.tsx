import React, { useEffect, useState } from 'react';
import { invoke } from '../../../api/ipc';
import { useLiveSelector } from '../../../state/livePlayback';
import type { ChordSegment, TrackChordsData } from '../../../types/analysis';
import { findActiveChord } from './bigScreenModel';

export interface BigScreenChordProps {
  /** Library id of the playing track; `null` for a stream. */
  trackId: number | null;
  title: string;
}

/** The chord sounding now, from cached analysis only. It renders when the chord changes. */
export const BigScreenChord: React.FC<BigScreenChordProps> = React.memo(({ trackId, title }) => {
  const [chords, setChords] = useState<readonly ChordSegment[]>([]);

  useEffect(() => {
    let active = true;
    setChords([]);
    if (!trackId) return;
    void (async () => {
      try {
        const cached = await invoke<TrackChordsData | null>('get_cached_chords', { trackId });
        if (active && cached?.chords?.length) setChords(cached.chords);
      } catch {
        // No cached chords: the readout stays away.
      }
    })();
    return () => {
      active = false;
    };
  }, [trackId]);

  const chord = useLiveSelector((s) => (chords.length > 0 ? findActiveChord(chords, s.positionMs) : null));
  if (!chord) return null;

  return (
    <span title={title} className="shrink-0 font-mono text-xs font-bold whitespace-nowrap text-lit-pink">
      {chord}
    </span>
  );
});

BigScreenChord.displayName = 'BigScreenChord';
