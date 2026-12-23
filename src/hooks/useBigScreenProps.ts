import { useMemo } from 'react';
import type { AmbienceMode } from '../components/player/ambienceModes';
import type { TapeType } from '../components/player/tapeThemes';
import type { WaveformZoomData } from '../components/player/waveformDetail';
import type { Language } from '../i18n';
import type { SpectralBandTriple } from '../types/analysis';
import type { AlbumRecord, PlaybackStatus, TrackRecord } from '../types/player';
import type { NowPlayingVisualMode } from '../types/navigation';
import type { PlaybackQueue } from '../types/queue';
import type { DspCombinationInfo } from '../views/dsp/DspStudioView';
import type { BigScreenViewProps } from '../views/player/BigScreenView';
import { playlistOriginOf, type PlaylistOrigins } from '../utils/playlistOrigins';
import { isStreamUri } from '../utils/radioStation';
import { useShallowMemo } from './useShallowMemo';
import type { useDspManager } from './useDspManager';
import type { useLibraryPlaybackActions } from './useLibraryPlaybackActions';
import type { useModalManager } from './useModalManager';
import type { usePlaybackController } from './usePlaybackController';
import type { usePlaybackQueue } from './usePlaybackQueue';

export interface UseBigScreenPropsOptions {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null;
  tracks: TrackRecord[];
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
  trackBpm: number | null;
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
  modalManager: Pick<ReturnType<typeof useModalManager>, 'setIsAudioPathModalOpen' | 'setIsLoFiModalOpen'>;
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

export function useBigScreenProps(options: UseBigScreenPropsOptions): BigScreenViewProps {
  const {
    status,
    filePath,
    currentPlayingTrack,
    currentAlbum,
    tracks,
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
    trackBpm,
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
  const isRadioStream = Boolean(
    status.current_track?.id.startsWith('radio-') || isStreamUri(trackUri),
  );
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
  const { setIsAudioPathModalOpen, setIsLoFiModalOpen } = modalManager;

  const props = useMemo<BigScreenViewProps>(() => {
    const resolvedQueue: PlaybackQueue = queue;
    const onMatchCover = () => {
      if (currentAlbum) {
        onOpenCoverPicker(currentAlbum);
        return;
      }
      const trackAlbum = currentPlayingTrack?.album_id
        ? albums.find((a) => a.id === currentPlayingTrack.album_id)?.title
        : null;
      onOpenCoverPicker({
        id: 0,
        title:
          status.current_track?.album ||
          trackAlbum ||
          status.current_track?.title ||
          currentPlayingTrack?.title ||
          'Unknown Album',
        album_artist:
          status.current_track?.artist ||
          currentPlayingTrack?.artist ||
          'Unknown Artist',
        year: null,
        cover_path: null,
        release_mbid: null,
      });
    };

    const onUploadCover = () => onUploadCustomCoverDirect(currentAlbum);
    const onToggleFavorite = libraryTrack
      ? () => toggleFavorite(libraryTrack.id)
      : undefined;

    return {
      trackId: status.current_track?.track_id ?? null,
      title: effectiveDisplayTitle,
      artist: effectiveDisplayArtist,
      album: currentAlbum?.title || status.current_track?.album || null,
      format: currentPlayingTrack?.format || 'FLAC',
      sampleRate: currentPlayingTrack?.sample_rate ?? null,
      bitDepth: currentPlayingTrack?.bit_depth ?? null,
      bpm: trackBpm ?? currentPlayingTrack?.bpm ?? null,
      coverUrl: currentCover,
      isCoverLoading,
      isTrackLoading: Boolean(status.is_loading),
      trackPath: currentPlayingTrack?.path || status.current_track?.uri || filePath || null,
      isFavorite: Boolean(libraryTrack?.is_favorite),
      isRadioStream,
      cleanLiveTitle,
      nowPlayingPlaylist,
      isPlaying: status.state === 'Playing',
      positionMs: status.position_ms ?? 0,
      durationMs: status.duration_ms,
      volume: status.volume,
      volumeUnit,
      pitchSemitones: status.pitch_semitones,
      tempoRatio: status.tempo_ratio,
      rateRatio: status.rate_ratio,
      engine: status.engine,
      processingStages: status.processing_stages,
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
      queue: resolvedQueue,
      tracks,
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
      onOpenAudioPathModal: () => setIsAudioPathModalOpen(true),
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
    currentPlayingTrack,
    albums,
    tracks,
    status.current_track,
    status.is_loading,
    status.state,
    status.position_ms,
    status.duration_ms,
    status.volume,
    status.pitch_semitones,
    status.tempo_ratio,
    status.rate_ratio,
    status.engine,
    status.processing_stages,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    trackBpm,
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
