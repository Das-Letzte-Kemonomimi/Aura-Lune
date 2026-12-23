import { useCallback } from 'react';
import { useLibraryActions, useLibraryState, useModalActions, usePreferencesState } from '../../../contexts/appContexts';
import type { TrackRecord } from '../../../types/library';
import { StatsDashboardView } from '../../../views/stats/StatsDashboardView';

/** Listening statistics. */
export function StatsViewHost() {
  const { language } = usePreferencesState();
  const { tracks, albums } = useLibraryState();
  const { handlePlayLibraryTrack } = useLibraryActions();
  const { setStatsModalTrack, setIsRecapModalOpen } = useModalActions();
  const playTrack = useCallback((track: TrackRecord) => void handlePlayLibraryTrack(track), [handlePlayLibraryTrack]);
  const openRecap = useCallback(() => setIsRecapModalOpen(true), [setIsRecapModalOpen]);

  return (
    <StatsDashboardView
      tracks={tracks}
      albums={albums}
      currentLang={language}
      onPlayTrack={playTrack}
      onOpenStatsModal={setStatsModalTrack}
      onOpenRecapModal={openRecap}
    />
  );
}
