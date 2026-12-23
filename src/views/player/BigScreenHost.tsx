import { useCallback } from 'react';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../contexts/appContexts';
import { useBigScreenProps } from '../../hooks/useBigScreenProps';
import { BigScreenView } from './BigScreenView';

/** The big screen. Its props are put together only while it is open. */
export function BigScreenHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const dsp = useDspState();
  const dspActions = useDspActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const modalActions = useModalActions();
  const { setIsBigScreen } = useShellActions();
  const { currentPlayingTrack } = playback;
  const { openCreateStemProject } = modalActions;

  const close = useCallback(() => setIsBigScreen(false), [setIsBigScreen]);
  const createStemProject = useCallback(
    () => openCreateStemProject(currentPlayingTrack),
    [openCreateStemProject, currentPlayingTrack],
  );

  const props = useBigScreenProps({
    status: playback.status,
    filePath: playback.filePath,
    currentPlayingTrack,
    currentAlbum: playback.currentAlbum,
    tracks: library.tracks,
    albums: library.albums,
    currentCover: playback.currentCover,
    isCoverLoading: playback.isCoverLoading,
    effectiveDisplayTitle: playback.effectiveDisplayTitle,
    effectiveDisplayArtist: playback.effectiveDisplayArtist,
    cleanLiveTitle: playback.cleanLiveTitle,
    trackWaveformPeaks: playback.trackWaveformPeaks,
    trackWaveformBands: playback.trackWaveformBands,
    trackWaveformZoom: playback.trackWaveformZoom,
    isWaveformLoading: playback.isWaveformLoading,
    trackBpm: playback.activeTrackKeyBpm.bpm,
    dspCombination: playback.dspCombination,
    dspBadgeTitle: playback.dspBadgeTitle,
    dspManager: { activeDspVibe: dsp.activeDspVibe, handleApplyDspVibe: dspActions.handleApplyDspVibe },
    playbackController: { ...playback, ...playbackActions },
    playbackQueue: { queue: playback.queue, playQueueIndex: playbackActions.playQueueIndex },
    libraryActions,
    modalManager: modalActions,
    queueOrigins: library.queueOrigins,
    infinityQueue: playback.infinityQueue,
    language: prefs.language,
    volumeUnit: prefs.volumeUnit,
    formatVolumeValue: prefsActions.formatVolumeValue,
    onToggleVolumeUnit: prefsActions.handleToggleVolumeUnit,
    visualMode: prefs.nowPlayingVisualMode,
    onVisualModeChange: prefsActions.handleSelectNowPlayingVisualMode,
    vinylRpm: prefs.vinylRpm,
    onVinylRpmChange: prefsActions.handleSelectVinylRpm,
    tapeType: prefs.tapeType,
    onTapeTypeChange: prefsActions.handleSelectTapeType,
    tapeSpeed: prefs.tapeSpeed,
    onTapeSpeedChange: prefsActions.handleSelectTapeSpeed,
    ambienceMode: prefs.ambienceMode,
    ambienceOpacity: prefs.ambienceOpacity,
    onOpenCoverPicker: modalActions.handleOpenCoverPicker,
    onUploadCustomCoverDirect: libraryActions.handleUploadCustomCoverDirect,
    onCreateStemProject: createStemProject,
    onClose: close,
  });

  return <BigScreenView {...props} />;
}
