import type { AppTab } from '../../types/navigation';
import { useMemo } from 'react';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import { isStreamUri } from '../../utils/radioStation';
import type { BottomPlaybackDockProps } from './BottomPlaybackDock';
import { isDockVisible } from './dockVisibility';
import type { usePlaybackController } from '../../hooks/usePlaybackController';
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
  /** Opens Now Playing at its top. */
  onOpenPlayer: () => void;
  setIsBigScreen: (big: boolean) => void;
  playbackController: Pick<
    ReturnType<typeof usePlaybackController>,
    | 'handleToggleShuffle'
    | 'handlePrevious'
    | 'handlePlayPause'
    | 'handleNext'
    | 'handleCycleLoopMode'
    | 'handleSeek'
    | 'handleSeekPreview'
    | 'handleSeekCommit'
    | 'handleToggleMute'
    | 'handleVolumeChange'
  >;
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
    onOpenPlayer,
    setIsBigScreen,
    playbackController,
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

  const isVisible = isDockVisible({ activeTab, isPlayerScrolledDown, status, currentPlayingTrack, filePath });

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
      onOpenPlayer,
      onToggleShuffle: playbackController.handleToggleShuffle,
      onPrevious: playbackController.handlePrevious,
      onPlayPause: playbackController.handlePlayPause,
      onNext: playbackController.handleNext,
      onCycleLoopMode: playbackController.handleCycleLoopMode,
      onSeek: playbackController.handleSeek,
      onSeekPreview: playbackController.handleSeekPreview,
      onSeekCommit: playbackController.handleSeekCommit,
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
      onOpenPlayer,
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
