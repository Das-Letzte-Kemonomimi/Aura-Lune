import { useCallback } from 'react';
import { useLibraryActions, useLibraryState, useModalActions, usePreferencesState } from '../../../contexts/appContexts';
import { useLibraryNavigation } from '../../../contexts/useLibraryNavigation';
import type { TrackRecord } from '../../../types/library';
import { StatsDashboardView } from '../../../views/stats/StatsDashboardView';

/** Listening statistics. */
export function StatsViewHost() {
  const { language } = usePreferencesState();
  const { tracks, albums } = useLibraryState();
  const { handlePlayLibraryTrack } = useLibraryActions();
  const { setStatsModalTrack, setIsRecapModalOpen } = useModalActions();
  const { openAlbum, openArtistByName } = useLibraryNavigation();
  const openAlbumById = useCallback(
    (albumId: number) => {
      const album = albums.find((a) => a.id === albumId);
      if (album) openAlbum(album);
    },
    [albums, openAlbum],
  );
  const playTrack = useCallback((track: TrackRecord) => void handlePlayLibraryTrack(track), [handlePlayLibraryTrack]);
  const openRecap = useCallback(() => setIsRecapModalOpen(true), [setIsRecapModalOpen]);

  return (
    <StatsDashboardView
      tracks={tracks}
      currentLang={language}
      onPlayTrack={playTrack}
      onOpenStatsModal={setStatsModalTrack}
      onOpenArtist={openArtistByName}
      onOpenAlbum={openAlbumById}
      onOpenRecapModal={openRecap}
    />
  );
}
