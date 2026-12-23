import { useCallback } from 'react';
import {
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { RadioView } from '../../../views/playlists/RadioView';

/** Internet radio: the built-in stations and the listener's own. */
export function RadioViewHost() {
  const { language } = usePreferencesState();
  const { status, currentRadioStation } = usePlaybackState();
  const { handleStop } = usePlaybackActions();
  const { customRadioStations } = useLibraryState();
  const { handlePlayRadioStation, handleDeleteCustomStation } = useLibraryActions();
  const { setIsAddStationModalOpen } = useModalActions();
  const openAddStation = useCallback(() => setIsAddStationModalOpen(true), [setIsAddStationModalOpen]);

  return (
    <RadioView
      currentLang={language}
      currentStation={currentRadioStation}
      isPlaying={status.state === 'Playing'}
      liveStreamTitle={status.live_stream_title}
      liveStreamCoverUrl={status.live_stream_cover_url}
      customStations={customRadioStations}
      onPlayStation={handlePlayRadioStation}
      onStop={handleStop}
      onOpenAddModal={openAddStation}
      onDeleteCustomStation={handleDeleteCustomStation}
    />
  );
}
