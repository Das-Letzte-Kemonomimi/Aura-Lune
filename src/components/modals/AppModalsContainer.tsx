import React from 'react';
import { useModalState } from '../../contexts/appContexts';
import {
  CommandPaletteModalHost,
  KeyboardShortcutsModalHost,
  MenuActionHosts,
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
 * An open dialog with its own loading boundary: while the code of one dialog loads, React hides
 * everything else inside the same boundary.
 */
function Dialog({ host: Host }: { host: React.ComponentType }) {
  return (
    <React.Suspense fallback={null}>
      <Host />
    </React.Suspense>
  );
}

/**
 * Every dialog of the app. It reads only which ones are open; an open dialog's host reads the rest,
 * so closed dialogs cost nothing while music plays. Later dialogs in the list open above earlier ones
 * of the same layer.
 */
export const AppModalsContainer = React.memo(function AppModalsContainer() {
  const modals = useModalState();

  return (
    <>
      {modals.showPlaylistModal && <Dialog host={PlaylistSelectModalHost} />}
      {modals.isShortcutsModalOpen && <Dialog host={KeyboardShortcutsModalHost} />}
      {modals.coverPickerState && <Dialog host={CoverArtPickerModalHost} />}
      {modals.showDesktopLyrics && <Dialog host={DesktopLyricsHost} />}
      {modals.isSleepTimerOpen && <Dialog host={SleepTimerModalHost} />}
      {modals.isAudioPathModalOpen && <Dialog host={AudioPathModalHost} />}
      {modals.isExportOpen && <Dialog host={ExportModalHost} />}
      {modals.isLoFiModalOpen && <Dialog host={LoFiModalHost} />}
      {modals.isHealthCheckModalOpen && <Dialog host={HealthCheckModalHost} />}
      {modals.isSoundscapeOpen && <Dialog host={SoundscapeModalHost} />}
      {modals.isHarmonicSuggesterOpen && <Dialog host={HarmonicSuggesterModalHost} />}
      {modals.isAutoEqOpen && <Dialog host={AutoEqModalHost} />}
      {modals.isParametricEqOpen && <Dialog host={ParametricEqModalHost} />}
      {modals.isDynamicsStudioOpen && <Dialog host={DynamicsStudioModalHost} />}
      <MenuActionHosts />
      {modals.statsModalTrack && <Dialog host={TrackStatsModalHost} />}
      {modals.isLoopEditorOpen && <Dialog host={LoopEditorModalHost} />}
      {modals.isPracticeModeOpen && <Dialog host={PracticeModeModalHost} />}
      {modals.isKeyBpmModalOpen && <Dialog host={KeyBpmModalHost} />}
      {modals.isAnalysisModalOpen && <Dialog host={MusicAnalysisModalHost} />}
      {modals.isStemStudioOpen && <Dialog host={StemStudioModalHost} />}
      {modals.isCreateStemProjectOpen && <Dialog host={CreateStemProjectModalHost} />}
      {modals.isRecapModalOpen && <Dialog host={RecapModalHost} />}
      {modals.tagEditorTrack && <Dialog host={TagEditorModalHost} />}
      {modals.isCommandPaletteOpen && <Dialog host={CommandPaletteModalHost} />}
      {modals.isCueModalOpen && <Dialog host={CueSheetModalHost} />}
      {modals.showDownloadHub && <Dialog host={DownloadHubModalHost} />}
      {modals.isBookmarksModalOpen && <Dialog host={TrackBookmarksModalHost} />}
      {modals.isDuplicateFinderOpen && <Dialog host={DuplicateFinderModalHost} />}
      {modals.isFileRenamerOpen && <Dialog host={FileRenamerModalHost} />}
      {modals.isSaveQueueModalOpen && <Dialog host={SaveQueueModalHost} />}
      {modals.isAddStationModalOpen && <Dialog host={AddRadioStationModalHost} />}
    </>
  );
});
