import React from 'react';
import { useModalState } from '../../contexts/appContexts';
import { DescribePlaylistHost } from './DescribePlaylistHost';
import { CommandPaletteModalHost, KeyboardShortcutsModalHost } from './hosts/appModalHosts';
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
import { SongActionsHost } from './SongActionsHost';

/** Every dialog by the modal state that opens it. A later one opens above an earlier one of the same layer. */
const DIALOGS = [
  ['showPlaylistModal', PlaylistSelectModalHost],
  ['isShortcutsModalOpen', KeyboardShortcutsModalHost],
  ['coverPickerState', CoverArtPickerModalHost],
  ['showDesktopLyrics', DesktopLyricsHost],
  ['isSleepTimerOpen', SleepTimerModalHost],
  ['isAudioPathModalOpen', AudioPathModalHost],
  ['isExportOpen', ExportModalHost],
  ['isLoFiModalOpen', LoFiModalHost],
  ['isHealthCheckModalOpen', HealthCheckModalHost],
  ['isSoundscapeOpen', SoundscapeModalHost],
  ['isHarmonicSuggesterOpen', HarmonicSuggesterModalHost],
  ['isAutoEqOpen', AutoEqModalHost],
  ['isParametricEqOpen', ParametricEqModalHost],
  ['isDynamicsStudioOpen', DynamicsStudioModalHost],
  ['statsModalTrack', TrackStatsModalHost],
  ['isLoopEditorOpen', LoopEditorModalHost],
  ['isPracticeModeOpen', PracticeModeModalHost],
  ['isKeyBpmModalOpen', KeyBpmModalHost],
  ['isAnalysisModalOpen', MusicAnalysisModalHost],
  ['isStemStudioOpen', StemStudioModalHost],
  ['isCreateStemProjectOpen', CreateStemProjectModalHost],
  ['isRecapModalOpen', RecapModalHost],
  ['tagEditorTrack', TagEditorModalHost],
  ['isCommandPaletteOpen', CommandPaletteModalHost],
  ['isCueModalOpen', CueSheetModalHost],
  ['showDownloadHub', DownloadHubModalHost],
  ['isBookmarksModalOpen', TrackBookmarksModalHost],
  ['isDuplicateFinderOpen', DuplicateFinderModalHost],
  ['isFileRenamerOpen', FileRenamerModalHost],
  ['isSaveQueueModalOpen', SaveQueueModalHost],
  ['isAddStationModalOpen', AddRadioStationModalHost],
] as const satisfies [keyof ReturnType<typeof useModalState>, React.ElementType][];

/**
 * Every dialog of the app. It reads only which ones are open; an open dialog's host reads the rest,
 * so closed dialogs cost nothing while music plays.
 */
export const AppModalsContainer = React.memo(function AppModalsContainer() {
  const modals = useModalState();

  return (
    <>
      {/* Each dialog has its own loading boundary, because React hides everything else inside one that waits for code. */}
      {DIALOGS.map(
        ([openState, Host]) =>
          modals[openState] && (
            <React.Suspense key={openState} fallback={null}>
              <Host />
            </React.Suspense>
          ),
      )}
      <SongActionsHost />
      <DescribePlaylistHost />
    </>
  );
});
