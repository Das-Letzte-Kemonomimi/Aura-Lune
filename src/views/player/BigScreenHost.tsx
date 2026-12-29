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
import { useLibraryNavigation } from '../../contexts/useLibraryNavigation';
import { useBigScreenProps } from '../../hooks/useBigScreenProps';
import { useTrackArtists } from '../../hooks/useTrackArtists';
import { useSnapshot } from '../../state/snapshotStore';
import { sleepCountdownStore } from '../../state/volatileStores';
import type { AlbumRecord } from '../../types/player';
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
  const { openAlbum, openArtistByName } = useLibraryNavigation();
  const { currentPlayingTrack } = playback;
  const currentTrackArtists = useTrackArtists(currentPlayingTrack?.id);
  const { openCreateStemProject } = modalActions;

  const close = useCallback(() => setIsBigScreen(false), [setIsBigScreen]);
  /** The library is behind the big screen, so that closes first. */
  const openAlbumInLibrary = useCallback(
    (album: AlbumRecord) => {
      close();
      openAlbum(album);
    },
    [close, openAlbum],
  );
  const openArtistInLibrary = useCallback(
    (name: string) => {
      close();
      openArtistByName(name);
    },
    [close, openArtistByName],
  );
  const createStemProject = useCallback(
    () => openCreateStemProject(currentPlayingTrack),
    [openCreateStemProject, currentPlayingTrack],
  );

  const props = useBigScreenProps({
    status: playback.status,
    filePath: playback.filePath,
    currentPlayingTrack,
    currentAlbum: playback.currentAlbum,
    currentTrackArtists,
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
    activeTrackKeyBpm: playback.activeTrackKeyBpm,
    handleToggleStopAfterCurrent: playbackActions.handleToggleStopAfterCurrent,
    handleCancelSleepTimer: playbackActions.handleCancelSleepTimer,
    handleOpenAlbumInLibrary: openAlbumInLibrary,
    handleOpenArtistInLibrary: currentPlayingTrack ? openArtistInLibrary : undefined,
    showMessage: prefsActions.showMessage,
    dspCombination: playback.dspCombination,
    dspBadgeTitle: playback.dspBadgeTitle,
    dspManager: { activeDspVibe: dsp.activeDspVibe, handleApplyDspVibe: dspActions.handleApplyDspVibe },
    playbackController: { ...playback, ...playbackActions },
    playbackQueue: { queue: playback.queue, playQueueIndex: playbackActions.playQueueIndex },
    libraryActions,
    modalManager: modalActions,
    queueOrigins: library.queueOrigins,
    infinityQueue: dsp.autoplayEnabled,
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

  const sleepTimerRemainingSec = useSnapshot(sleepCountdownStore);
  return (
    <BigScreenView
      {...props}
      sleepTimerRemainingSec={sleepTimerRemainingSec}
      sleepTimerTargetMode={playback.sleepTimerTargetMode}
    />
  );
}
