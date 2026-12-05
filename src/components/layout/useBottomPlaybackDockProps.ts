import type { AppTab } from '../../types/navigation';
import React, { useMemo } from 'react';
import { useShallowMemo } from '../../hooks/useShallowMemo';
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
  mainContentRef: React.RefObject<HTMLElement | null>;
  setActiveTab: (tab: AppTab) => void;
  handleOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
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
    mainContentRef,
    setActiveTab,
    handleOpenContainingFolder,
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
  const isStream = /^https?:\/\//.test(status.current_track?.uri ?? filePath);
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
      onScrollToTopOrSwitchTab: () => {
        if (activeTab === 'player') {
          mainContentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setActiveTab('player');
        }
      },
      onOpenContainingFolder: handleOpenContainingFolder,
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
      mainContentRef,
      setActiveTab,
      handleOpenContainingFolder,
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
