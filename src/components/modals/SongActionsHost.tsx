import React, { useEffect, useState } from 'react';
import type { Translations } from '../../i18n';
import type { TrackRecord } from '../../types/library';
import { SONG_CREDITS_EVENT } from '../../state/songActions';

const SongCreditsModal = React.lazy(() => import('./SongCreditsModal').then((m) => ({ default: m.SongCreditsModal })));

export interface SongActionsHostProps {
  tracks: TrackRecord[];
  loc: Translations;
  onPlay: (track: TrackRecord) => void;
}

/** Listens for the actions of `state/songActions` and shows what they open. */
export const SongActionsHost: React.FC<SongActionsHostProps> = ({ tracks, loc, onPlay }) => {
  const [creditsId, setCreditsId] = useState<number | null>(null);

  useEffect(() => {
    const openCredits = (event: Event) => setCreditsId((event as CustomEvent<number>).detail);
    window.addEventListener(SONG_CREDITS_EVENT, openCredits);
    return () => window.removeEventListener(SONG_CREDITS_EVENT, openCredits);
  }, []);

  const creditsTrack = creditsId === null ? undefined : tracks.find((t) => t.id === creditsId);
  if (!creditsTrack) return null;

  return (
    <React.Suspense fallback={null}>
      <SongCreditsModal
        key={creditsTrack.id}
        track={creditsTrack}
        tracks={tracks}
        loc={loc}
        onPlay={onPlay}
        onClose={() => setCreditsId(null)}
      />
    </React.Suspense>
  );
};
