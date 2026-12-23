import React from 'react';
import {
  useDspActions,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { DescribePlaylistHost } from '../DescribePlaylistHost';
import { SongActionsHost } from '../SongActionsHost';

const KeyboardShortcutsModal = React.lazy(() => import('../KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal })));
const CommandPaletteModal = React.lazy(() => import('../CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal })));

/** What track menus open through `state/songActions` and `state/describePlaylist`: always listening. */
export function MenuActionHosts() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { tracks } = useLibraryState();
  const { handlePlayLibraryTrack } = useLibraryActions();

  return (
    <>
      <SongActionsHost tracks={tracks} loc={loc} onPlay={handlePlayLibraryTrack} showMessage={showMessage} />
      <DescribePlaylistHost loc={loc} showMessage={showMessage} />
    </>
  );
}

/** The list of keyboard shortcuts. */
export function KeyboardShortcutsModalHost() {
  const { loc } = usePreferencesState();
  const { setIsShortcutsModalOpen } = useModalActions();
  return <KeyboardShortcutsModal isOpen onClose={() => setIsShortcutsModalOpen(false)} loc={loc} />;
}

/** The command palette (Ctrl+K). */
export function CommandPaletteModalHost() {
  const { language } = usePreferencesState();
  const { setAmbienceMode } = usePreferencesActions();
  const { status } = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const { tracks, albums } = useLibraryState();
  const { handlePlayLibraryTrack, handleShuffleAll } = useLibraryActions();
  const { handleEngineChange, handleResetDsp } = useDspActions();
  const { setIsBigScreen, setActiveTab } = useShellActions();
  const modalActions = useModalActions();

  return (
    <CommandPaletteModal
      tracks={tracks}
      albums={albums}
      isPlaying={status.state === 'Playing'}
      currentLang={language}
      stopAfterCurrent={status.stop_after_current ?? false}
      onClose={() => modalActions.setIsCommandPaletteOpen(false)}
      onPlayTrack={(track) => void handlePlayLibraryTrack(track)}
      onAddToQueue={(track) => void playbackActions.addTrackToQueue(track)}
      onTogglePlay={playbackActions.handlePlayPause}
      onNext={playbackActions.handleNext}
      onPrevious={playbackActions.handlePrevious}
      onToggleShuffle={playbackActions.handleToggleShuffle}
      onToggleStopAfterCurrent={playbackActions.handleToggleStopAfterCurrent}
      onSetAmbience={setAmbienceMode}
      onSetDspEngine={(engine) => void handleEngineChange(engine)}
      onResetDsp={handleResetDsp}
      onOpenBigScreen={() => setIsBigScreen(true)}
      onOpenReplayGainScanner={() => setActiveTab('playback')}
      onOpenSoundscape={() => modalActions.setIsSoundscapeOpen(true)}
      onOpenHarmonicSuggester={() => modalActions.setIsHarmonicSuggesterOpen(true)}
      onOpenAutoEq={() => modalActions.setIsAutoEqOpen(true)}
      onOpenParametricEq={() => modalActions.setIsParametricEqOpen(true)}
      onOpenDynamicsStudio={() => modalActions.setIsDynamicsStudioOpen(true)}
      onShuffleAll={() => void handleShuffleAll()}
      onOpenAudioPath={() => modalActions.setIsAudioPathModalOpen(true)}
      onOpenHealthCheck={() => modalActions.setIsHealthCheckModalOpen(true)}
      onSelectTab={setActiveTab}
    />
  );
}
