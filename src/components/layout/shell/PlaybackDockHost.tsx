import {
  useLibraryActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../../contexts/appContexts';
import { useLibraryNavigation } from '../../../contexts/useLibraryNavigation';
import { usePlayerBarLayoutAttribute } from '../../../hooks/usePlayerBarLayout';
import { formatTime } from '../../../utils/timeFormat';
import { BottomPlaybackDock } from '../BottomPlaybackDock';
import { useBottomPlaybackDockProps } from '../useBottomPlaybackDockProps';

/** The player bar at the bottom. */
export function PlaybackDockHost() {
  const { language, loc } = usePreferencesState();
  const { formatVolumeValue } = usePreferencesActions();
  const shell = useShellState();
  const shellActions = useShellActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const { isQueueOpen } = useModalState();
  const { handleToggleFavorite } = useLibraryActions();
  const { openAlbum, openArtist } = useLibraryNavigation();
  const layout = usePlayerBarLayoutAttribute();

  const props = useBottomPlaybackDockProps({
    activeTab: shell.activeTab,
    isPlayerScrolledDown: shell.isPlayerScrolledDown,
    status: playback.status,
    currentPlayingTrack: playback.currentPlayingTrack,
    filePath: playback.filePath,
    language,
    loc,
    effectiveDisplayTitle: playback.effectiveDisplayTitle,
    effectiveDisplayArtist: playback.effectiveDisplayArtist,
    currentCover: playback.currentCover,
    isCoverLoading: playback.isCoverLoading,
    queue: playback.queue,
    formatTime,
    formatVolumeValue,
    onOpenPlayer: shellActions.openPlayer,
    setIsBigScreen: shellActions.setIsBigScreen,
    playbackController: playbackActions,
    toggleMiniPlayer: shellActions.toggleMiniPlayer,
    layout,
    currentAlbum: playback.currentAlbum,
    showLyrics: shell.playerTab === 'lyrics',
    isQueueOpen,
    onOpenLyrics: shellActions.openLyrics,
    onToggleQueue: shellActions.handleShowQueue,
    onToggleFavorite: handleToggleFavorite,
    onOpenAlbum: openAlbum,
    onOpenArtist: openArtist,
  });

  return <BottomPlaybackDock {...props} />;
}
