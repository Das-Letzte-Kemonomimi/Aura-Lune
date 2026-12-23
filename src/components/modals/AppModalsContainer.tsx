import React from 'react';
import { useModalState } from '../../contexts/appContexts';
import {
  CommandPaletteModalHost,
  KeyboardShortcutsModalHost,
  MenuActionHosts,
  OnboardingModalHost,
} from './hosts/appModalHosts';
import {
  CoverArtPickerModalHost,
  CueSheetModalHost,
  DownloadHubModalHost,
  DuplicateFinderModalHost,
  FileRenamerModalHost,
  RecapModalHost,
  TagEditorModalHost,
  TrackStatsModalHost,
} from './hosts/libraryModalHosts';
import {
  DesktopLyricsHost,
  ExportModalHost,
  KeyBpmModalHost,
  LoopEditorModalHost,
  PracticeModeModalHost,
  SleepTimerModalHost,
  TrackBookmarksModalHost,
} from './hosts/playbackModalHosts';
import { AddRadioStationModalHost, PlaylistSelectModalHost, SaveQueueModalHost } from './hosts/playlistModalHosts';
import {
  AudioPathModalHost,
  AutoEqModalHost,
  DynamicsStudioModalHost,
  HarmonicSuggesterModalHost,
  HealthCheckModalHost,
  LoFiModalHost,
  ParametricEqModalHost,
  SoundscapeModalHost,
} from './hosts/soundModalHosts';
import { CreateStemProjectModalHost, MusicAnalysisModalHost, StemStudioModalHost } from './hosts/stemModalHosts';

/**
 * Every dialog of the app. It reads only which ones are open; an open dialog's host reads the rest,
 * so closed dialogs cost nothing while music plays. Later dialogs in the list open above earlier ones
 * of the same layer.
 */
export const AppModalsContainer = React.memo(function AppModalsContainer() {
  const modals = useModalState();

  return (
    <React.Suspense fallback={null}>
      {modals.showPlaylistModal && <PlaylistSelectModalHost />}
      {modals.isShortcutsModalOpen && <KeyboardShortcutsModalHost />}
      {modals.coverPickerState && <CoverArtPickerModalHost />}
      {modals.showDesktopLyrics && <DesktopLyricsHost />}
      {modals.isSleepTimerOpen && <SleepTimerModalHost />}
      {modals.isAudioPathModalOpen && <AudioPathModalHost />}
      {modals.isExportOpen && <ExportModalHost />}
      {modals.isLoFiModalOpen && <LoFiModalHost />}
      {modals.isHealthCheckModalOpen && <HealthCheckModalHost />}
      {modals.isSoundscapeOpen && <SoundscapeModalHost />}
      {modals.isHarmonicSuggesterOpen && <HarmonicSuggesterModalHost />}
      {modals.isAutoEqOpen && <AutoEqModalHost />}
      {modals.isParametricEqOpen && <ParametricEqModalHost />}
      {modals.isDynamicsStudioOpen && <DynamicsStudioModalHost />}
      <MenuActionHosts />
      {modals.statsModalTrack && <TrackStatsModalHost />}
      {modals.isLoopEditorOpen && <LoopEditorModalHost />}
      {modals.isPracticeModeOpen && <PracticeModeModalHost />}
      {modals.isOnboardingOpen && <OnboardingModalHost />}
      {modals.isKeyBpmModalOpen && <KeyBpmModalHost />}
      {modals.isAnalysisModalOpen && <MusicAnalysisModalHost />}
      {modals.isStemStudioOpen && <StemStudioModalHost />}
      {modals.isCreateStemProjectOpen && <CreateStemProjectModalHost />}
      {modals.isRecapModalOpen && <RecapModalHost />}
      {modals.tagEditorTrack && <TagEditorModalHost />}
      {modals.isCommandPaletteOpen && <CommandPaletteModalHost />}
      {modals.isCueModalOpen && <CueSheetModalHost />}
      {modals.showDownloadHub && <DownloadHubModalHost />}
      {modals.isBookmarksModalOpen && <TrackBookmarksModalHost />}
      {modals.isDuplicateFinderOpen && <DuplicateFinderModalHost />}
      {modals.isFileRenamerOpen && <FileRenamerModalHost />}
      {modals.isSaveQueueModalOpen && <SaveQueueModalHost />}
      {modals.isAddStationModalOpen && <AddRadioStationModalHost />}
    </React.Suspense>
  );
});
