import type { AppTab } from '../../types/navigation';
import { useMemo } from 'react';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import { isStreamUri } from '../../utils/radioStation';
import type { BottomPlaybackDockProps } from './BottomPlaybackDock';
import type { usePlaybackController } from '../../hooks/usePlaybackController';
import type { useDspManager } from '../../hooks/useDspManager';
import type { PlaybackStatus, TrackRecord } from '../../types/player';
import type { AlbumRecord } from '../../types/library';
import type { PlayerBarLayout } from '../../hooks/usePlayerBarLayout';
import type { PlaybackQueue } from '../../types/queue';
import type { Language, Translations } from '../../i18n';

export interface UseBottomPlaybackDockPropsOptions {
  activeTab: AppTab;
  isPlayerScrolledDown: boolean;
  status: PlaybackStatus;
  currentPlayingTrack: TrackRecord | null;
  filePath: string;
  language: Language;
  loc: Translations;
  effectiveDisplayTitle: string;
  effectiveDisplayArtist: string;
  currentCover: string | null;
  isCoverLoading?: boolean;
  queue: PlaybackQueue;
  formatTime: (ms: number) => string;
  formatVolumeValue: (gain: number) => string;
  setActiveTab: (tab: AppTab) => void;
  setIsBigScreen: (big: boolean) => void;
  playbackController: ReturnType<typeof usePlaybackController>;
  dspManager: ReturnType<typeof useDspManager>;
  toggleMiniPlayer: () => void;
  layout: PlayerBarLayout;
  currentAlbum: AlbumRecord | null;
  showLyrics: boolean;
  isQueueOpen: boolean;
  onOpenLyrics: () => void;
  onToggleQueue: () => void;
  onToggleFavorite: (trackId: number) => void;
  onOpenAlbum: (album: AlbumRecord) => void;
  onOpenArtist: (track: TrackRecord) => void;
}

export function useBottomPlaybackDockProps(
  options: UseBottomPlaybackDockPropsOptions
): BottomPlaybackDockProps {
  const {
    activeTab,
    isPlayerScrolledDown,
    status,
    currentPlayingTrack,
    filePath,
    language,
    loc,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    currentCover,
    isCoverLoading,
    queue,
    formatTime,
    formatVolumeValue,
    setActiveTab,
    setIsBigScreen,
    playbackController,
    dspManager,
    toggleMiniPlayer,
    layout,
    currentAlbum,
    showLyrics,
    isQueueOpen,
    onOpenLyrics,
    onToggleQueue,
    onToggleFavorite,
    onOpenAlbum,
    onOpenArtist,
  } = options;

  // A stream is not a library track, even if the last played track is still known.
  const isStream = isStreamUri(status.current_track?.uri ?? filePath);
  const libraryTrack = isStream ? null : currentPlayingTrack;
  const isLyricsOpen = showLyrics && activeTab === 'player';

  const isVisible =
    (activeTab !== 'player' || isPlayerScrolledDown) &&
    Boolean(
      status.state === 'Playing' ||
      status.state === 'Paused' ||
      currentPlayingTrack ||
      status.current_track ||
      filePath
    );

  const props = useMemo<BottomPlaybackDockProps>(
    () => ({
      isVisible,
      activeTab,
      language,
      loc,
      status,
      currentPlayingTrack,
      effectiveDisplayTitle,
      effectiveDisplayArtist,
      currentCover,
      isCoverLoading,
      filePath,
      queue,
      formatTime,
      formatVolumeValue,
      onOpenPlayer: () => setActiveTab('player'),
      onToggleShuffle: playbackController.handleToggleShuffle,
      onPrevious: playbackController.handlePrevious,
      onPlayPause: playbackController.handlePlayPause,
      onNext: playbackController.handleNext,
      onCycleLoopMode: playbackController.handleCycleLoopMode,
      onSeek: playbackController.handleSeek,
      onSeekPreview: playbackController.handleSeekPreview,
      onSeekCommit: playbackController.handleSeekCommit,
      onCycleDspEngine: dspManager.handleCycleDspEngine,
      onSelectDspEngine: dspManager.handleEngineChange,
      onToggleMute: playbackController.handleToggleMute,
      onVolumeChange: playbackController.handleVolumeChange,
      onToggleMiniPlayer: toggleMiniPlayer,
      onOpenBigScreen: () => setIsBigScreen(true),
      layout,
      isLyricsOpen,
      isQueueOpen,
      onOpenLyrics,
      onToggleQueue,
      onToggleFavorite: libraryTrack ? onToggleFavorite : undefined,
      onOpenAlbum: libraryTrack && currentAlbum ? () => onOpenAlbum(currentAlbum) : undefined,
      onOpenArtist: libraryTrack?.artist ? () => onOpenArtist(libraryTrack) : undefined,
    }),
    [
      isVisible,
      activeTab,
      language,
      loc,
      status,
      currentPlayingTrack,
      effectiveDisplayTitle,
      effectiveDisplayArtist,
      currentCover,
      isCoverLoading,
      filePath,
      queue,
      formatTime,
      formatVolumeValue,
        setActiveTab,
      setIsBigScreen,
      playbackController.handleToggleShuffle,
      playbackController.handlePrevious,
      playbackController.handlePlayPause,
      playbackController.handleNext,
      playbackController.handleCycleLoopMode,
      playbackController.handleSeek,
      playbackController.handleSeekPreview,
      playbackController.handleSeekCommit,
      playbackController.handleToggleMute,
      playbackController.handleVolumeChange,
      dspManager.handleCycleDspEngine,
      dspManager.handleEngineChange,
      toggleMiniPlayer,
      layout,
      isLyricsOpen,
      isQueueOpen,
      onOpenLyrics,
      onToggleQueue,
      onToggleFavorite,
      libraryTrack,
      currentAlbum,
      onOpenAlbum,
      onOpenArtist,
    ]
  );

  return useShallowMemo(props);
}
