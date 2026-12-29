import { useMemo } from 'react';
import type { AmbienceMode } from '../components/player/ambienceModes';
import type { TapeType } from '../components/player/tapeThemes';
import type { WaveformZoomData } from '../components/player/waveformDetail';
import type { Language } from '../i18n';
import type { SpectralBandTriple } from '../types/analysis';
import type { AlbumRecord, PlaybackStatus, TrackRecord } from '../types/player';
import type { NowPlayingVisualMode } from '../types/navigation';
import type { DspCombinationInfo } from '../views/dsp/DspStudioView';
import type { BigScreenViewProps } from '../views/player/BigScreenView';
import { playlistOriginOf, type PlaylistOrigins } from '../utils/playlistOrigins';
import { isRadioStationItem, isStreamUri } from '../utils/radioStation';
import { albumForCover } from '../views/player/sections/playerMoreModel';
import { useShallowMemo } from './useShallowMemo';
import type { useDspManager } from './useDspManager';
import type { useLibraryPlaybackActions } from './useLibraryPlaybackActions';
import type { useModalManager } from './useModalManager';
import type { usePlaybackController } from './usePlaybackController';
import type { usePlaybackQueue } from './usePlaybackQueue';

export interface UseBigScreenPropsOptions
  extends Pick<
    BigScreenViewProps,
    | 'activeTrackKeyBpm'
    | 'handleToggleStopAfterCurrent'
    | 'handleCancelSleepTimer'
    | 'handleOpenAlbumInLibrary'
    | 'handleOpenArtistInLibrary'
    | 'currentTrackArtists'
    | 'showMessage'
  > {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null;
  albums: AlbumRecord[];
  currentCover: string | null;
  isCoverLoading: boolean;
  effectiveDisplayTitle: string;
  effectiveDisplayArtist: string;
  cleanLiveTitle: string | null;
  trackWaveformPeaks: number[] | null;
  trackWaveformBands: SpectralBandTriple[] | null;
  trackWaveformZoom?: WaveformZoomData;
  isWaveformLoading: boolean;
  dspCombination: DspCombinationInfo;
  dspBadgeTitle: string;
  dspManager: Pick<ReturnType<typeof useDspManager>, 'handleApplyDspVibe' | 'activeDspVibe'>;
  playbackController: Pick<
    ReturnType<typeof usePlaybackController>,
    | 'loopPointA'
    | 'loopPointB'
    | 'currentBookmark'
    | 'currentTrackBookmarks'
    | 'handlePlayPause'
    | 'handlePrevious'
    | 'handleNext'
    | 'handleSeek'
    | 'handleSeekPreview'
    | 'handleSeekCommit'
    | 'handleSeekCancel'
    | 'handleVolumeChange'
    | 'handleToggleMute'
    | 'handleToggleShuffle'
    | 'handleCycleLoopMode'
  >;
  playbackQueue: Pick<ReturnType<typeof usePlaybackQueue>, 'queue' | 'playQueueIndex'>;
  libraryActions: Pick<ReturnType<typeof useLibraryPlaybackActions>, 'handleSaveBookmark' | 'handleToggleFavorite'>;
  modalManager: Pick<ReturnType<typeof useModalManager>, 'setIsAudioPathModalOpen' | 'setIsLoFiModalOpen' | 'setIsLoopEditorOpen'>;
  queueOrigins: PlaylistOrigins;
  infinityQueue: boolean;
  language: Language;
  volumeUnit: 'percent' | 'db';
  formatVolumeValue: (gain: number, unit?: 'percent' | 'db') => string;
  onToggleVolumeUnit: () => void;
  visualMode: NowPlayingVisualMode;
  onVisualModeChange: (mode: NowPlayingVisualMode) => void;
  vinylRpm: 33 | 45;
  onVinylRpmChange: (rpm: 33 | 45) => void;
  tapeType: TapeType;
  onTapeTypeChange: (type: TapeType) => void;
  tapeSpeed: '7.5' | '3.75';
  onTapeSpeedChange: (speed: '7.5' | '3.75') => void;
  ambienceMode: AmbienceMode;
  ambienceOpacity: number;
  onOpenCoverPicker: (album: AlbumRecord) => void;
  onUploadCustomCoverDirect: (album: AlbumRecord | null) => void;
  onCreateStemProject: () => void;
  onClose: () => void;
}

/** Without the sleep countdown: it changes every second and would renew every callback made here. */
type BigScreenStableProps = Omit<BigScreenViewProps, 'sleepTimerRemainingSec' | 'sleepTimerTargetMode'>;

export function useBigScreenProps(options: UseBigScreenPropsOptions): BigScreenStableProps {
  const {
    status,
    filePath,
    currentPlayingTrack,
    currentAlbum,
    currentTrackArtists,
    albums,
    currentCover,
    isCoverLoading,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    cleanLiveTitle,
    trackWaveformPeaks,
    trackWaveformBands,
    trackWaveformZoom,
    isWaveformLoading,
    activeTrackKeyBpm,
    handleToggleStopAfterCurrent,
    handleCancelSleepTimer,
    handleOpenAlbumInLibrary,
    handleOpenArtistInLibrary,
    showMessage,
    dspCombination,
    dspBadgeTitle,
    dspManager,
    playbackController,
    playbackQueue,
    libraryActions,
    modalManager,
    queueOrigins,
    infinityQueue,
    language,
    volumeUnit,
    formatVolumeValue,
    onToggleVolumeUnit,
    visualMode,
    onVisualModeChange,
    vinylRpm,
    onVinylRpmChange,
    tapeType,
    onTapeTypeChange,
    tapeSpeed,
    onTapeSpeedChange,
    ambienceMode,
    ambienceOpacity,
    onOpenCoverPicker,
    onUploadCustomCoverDirect,
    onCreateStemProject,
    onClose,
  } = options;

  const trackUri = status.current_track?.uri ?? filePath;
  const isRadioStream = isRadioStationItem(status.current_track) || isStreamUri(trackUri);
  const libraryTrack = isRadioStream ? null : currentPlayingTrack;
  const nowPlayingPlaylist = playlistOriginOf(queueOrigins, status.current_track?.id);

  const {
    handleApplyDspVibe,
    activeDspVibe,
  } = dspManager;
  const {
    loopPointA,
    loopPointB,
    currentBookmark,
    currentTrackBookmarks,
    handlePlayPause,
    handlePrevious,
    handleNext,
    handleSeek,
    handleSeekPreview,
    handleSeekCommit,
    handleSeekCancel,
    handleVolumeChange,
    handleToggleMute,
    handleToggleShuffle,
    handleCycleLoopMode,
  } = playbackController;
  const { queue, playQueueIndex } = playbackQueue;
  const { handleSaveBookmark, handleToggleFavorite: toggleFavorite } = libraryActions;
  const { setIsAudioPathModalOpen, setIsLoFiModalOpen, setIsLoopEditorOpen } = modalManager;

  const props = useMemo<BigScreenStableProps>(() => {
    const hasOwnCover = Boolean(currentAlbum?.is_placeholder);
    const onMatchCover = hasOwnCover
      ? undefined
      : () => onOpenCoverPicker(albumForCover(currentAlbum, currentPlayingTrack, albums, status));
    const onUploadCover = hasOwnCover ? undefined : () => onUploadCustomCoverDirect(currentAlbum);
    const onToggleFavorite = libraryTrack
      ? () => toggleFavorite(libraryTrack.id)
      : undefined;

    return {
      status,
      currentPlayingTrack,
      currentAlbum,
      currentTrackArtists,
      title: effectiveDisplayTitle,
      artist: effectiveDisplayArtist,
      album: currentAlbum?.title || status.current_track?.album || null,
      coverUrl: currentCover,
      isCoverLoading,
      trackPath: currentPlayingTrack?.path || status.current_track?.uri || filePath || null,
      isRadioStream,
      cleanLiveTitle,
      nowPlayingPlaylist,
      volumeUnit,
      activeTrackKeyBpm,
      handleToggleStopAfterCurrent,
      handleCancelSleepTimer,
      handleOpenAlbumInLibrary,
      handleOpenArtistInLibrary,
      setIsAudioPathModalOpen,
      setIsLoopEditorOpen,
      showMessage,
      dspCombination,
      dspBadgeTitle,
      activeDspVibe,
      waveformPeaks: trackWaveformPeaks ?? undefined,
      waveformBands: trackWaveformBands ?? undefined,
      waveformZoom: trackWaveformZoom,
      isWaveformLoading,
      currentLang: language,
      visualMode,
      onVisualModeChange,
      vinylRpm,
      onVinylRpmChange,
      tapeType,
      onTapeTypeChange,
      tapeSpeed,
      onTapeSpeedChange,
      queue,
      albums,
      infinityQueue,
      loopPointA,
      loopPointB,
      currentBookmark,
      trackBookmarks: currentTrackBookmarks,
      ambienceMode,
      ambienceOpacity,
      onPlayPause: handlePlayPause,
      onPrev: handlePrevious,
      onNext: handleNext,
      onSeek: handleSeek,
      onSeekPreview: handleSeekPreview,
      onSeekCommit: handleSeekCommit,
      onSeekCancel: handleSeekCancel,
      onVolumeChange: handleVolumeChange,
      onToggleMute: handleToggleMute,
      formatVolumeValue,
      onToggleVolumeUnit,
      onToggleShuffle: handleToggleShuffle,
      onCycleLoopMode: handleCycleLoopMode,
      onPlayQueueIndex: playQueueIndex,
      onSaveBookmark: handleSaveBookmark,
      onToggleFavorite,
      onApplyDspVibe: handleApplyDspVibe,
      onOpenLoFiModal: () => setIsLoFiModalOpen(true),
      onCreateStemProject,
      onMatchCover,
      onUploadCover,
      onClose,
    };
  }, [
    queue,
    playQueueIndex,
    currentAlbum,
    currentTrackArtists,
    currentPlayingTrack,
    albums,
    status,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    activeTrackKeyBpm,
    handleToggleStopAfterCurrent,
    handleCancelSleepTimer,
    handleOpenAlbumInLibrary,
    handleOpenArtistInLibrary,
    setIsLoopEditorOpen,
    showMessage,
    currentCover,
    isCoverLoading,
    filePath,
    libraryTrack,
    isRadioStream,
    cleanLiveTitle,
    nowPlayingPlaylist,
    volumeUnit,
    dspCombination,
    dspBadgeTitle,
    activeDspVibe,
    handleApplyDspVibe,
    trackWaveformPeaks,
    trackWaveformBands,
    trackWaveformZoom,
    isWaveformLoading,
    language,
    visualMode,
    onVisualModeChange,
    vinylRpm,
    onVinylRpmChange,
    tapeType,
    onTapeTypeChange,
    tapeSpeed,
    onTapeSpeedChange,
    infinityQueue,
    loopPointA,
    loopPointB,
    currentBookmark,
    currentTrackBookmarks,
    handlePlayPause,
    handlePrevious,
    handleNext,
    handleSeek,
    handleSeekPreview,
    handleSeekCommit,
    handleSeekCancel,
    handleVolumeChange,
    handleToggleMute,
    handleToggleShuffle,
    handleCycleLoopMode,
    handleSaveBookmark,
    toggleFavorite,
    setIsAudioPathModalOpen,
    setIsLoFiModalOpen,
    ambienceMode,
    ambienceOpacity,
    formatVolumeValue,
    onToggleVolumeUnit,
    onOpenCoverPicker,
    onUploadCustomCoverDirect,
    onCreateStemProject,
    onClose,
  ]);

  return useShallowMemo(props);
}
