import React, { Suspense } from 'react';
import {
  useLibraryState,
  usePlaybackState,
  usePreferencesState,
  useShellState,
} from '../../contexts/appContexts';
import type { AppTab } from '../../types/navigation';
import { cn } from '../../utils/cn';
import { ViewLoadingSkeleton } from './ViewLoadingSkeleton';
import { isDockVisible } from './dockVisibility';

const PlayerViewHost = React.lazy(() => import('./viewHosts/PlayerViewHost').then((m) => ({ default: m.PlayerViewHost })));
const LibraryViewHost = React.lazy(() => import('./viewHosts/LibraryViewHost').then((m) => ({ default: m.LibraryViewHost })));
const DspStudioViewHost = React.lazy(() => import('./viewHosts/DspStudioViewHost').then((m) => ({ default: m.DspStudioViewHost })));
const PlaylistsViewHost = React.lazy(() => import('./viewHosts/PlaylistsViewHost').then((m) => ({ default: m.PlaylistsViewHost })));
const SearchViewHost = React.lazy(() => import('./viewHosts/SearchViewHost').then((m) => ({ default: m.SearchViewHost })));
const StemProjectsViewHost = React.lazy(() => import('./viewHosts/StemProjectsViewHost').then((m) => ({ default: m.StemProjectsViewHost })));
const RadioViewHost = React.lazy(() => import('./viewHosts/RadioViewHost').then((m) => ({ default: m.RadioViewHost })));
const StatsViewHost = React.lazy(() => import('./viewHosts/StatsViewHost').then((m) => ({ default: m.StatsViewHost })));
const DownloadsViewHost = React.lazy(() => import('./viewHosts/DownloadsViewHost').then((m) => ({ default: m.DownloadsViewHost })));

/** The outline of a view while its code loads, shaped like what the listener left there. */
function ViewFallback({ tab }: { tab: AppTab }) {
  const { layoutMaxWidth, loc, nowPlayingVisualMode } = usePreferencesState();
  const { playerTab } = useShellState();
  const library = useLibraryState();

  return (
    <ViewLoadingSkeleton
      tab={tab}
      layoutMaxWidth={layoutMaxWidth}
      loc={loc}
      visualMode={nowPlayingVisualMode}
      showLyrics={playerTab === 'lyrics'}
      librarySubView={library.librarySubView}
      albumViewMode={library.albumViewMode}
      albumGridSize={library.albumGridSize}
      hasSelectedAlbumDetail={Boolean(library.selectedAlbumDetail)}
      hasSelectedPlaylist={Boolean(library.selectedPlaylist)}
    />
  );
}

/** Takes no props: only the open view follows the player, not the frame around it. */
const ActiveView = React.memo(function ActiveView() {
  const { activeTab } = useShellState();
  const { layoutMaxWidth } = usePreferencesState();

  if (activeTab === 'player') {
    return (
      <Suspense key="player" fallback={<ViewFallback tab="player" />}>
        <PlayerViewHost />
      </Suspense>
    );
  }

  return (
    <div className="mx-auto w-full px-1 py-2 sm:px-2" style={{ maxWidth: layoutMaxWidth }}>
      <Suspense key={activeTab} fallback={<ViewFallback tab={activeTab} />}>
        {activeTab === 'library' && <LibraryViewHost />}
        {activeTab === 'dsp' && <DspStudioViewHost />}
        {activeTab === 'playlists' && <PlaylistsViewHost />}
        {activeTab === 'search' && <SearchViewHost />}
        {activeTab === 'stem-projects' && <StemProjectsViewHost />}
        {activeTab === 'radio' && <RadioViewHost />}
        {activeTab === 'stats' && <StatsViewHost />}
        {activeTab === 'downloads' && <DownloadsViewHost />}
      </Suspense>
    </div>
  );
});

/** The scrolling main area with the open view. */
export function MainContentRouter() {
  const { mainContentRef, activeTab, isPlayerScrolledDown } = useShellState();
  const { status, currentPlayingTrack, filePath } = usePlaybackState();
  const dockVisible = isDockVisible({ activeTab, isPlayerScrolledDown, status, currentPlayingTrack, filePath });

  return (
    <main
      ref={mainContentRef}
      data-dock-visible={dockVisible ? 'true' : undefined}
      // Reserves clearance for the BottomPlaybackDock (`--dock-height`) when visible.
      className={cn('min-h-0 flex-1 overflow-y-auto will-change-scroll', dockVisible && 'pb-above-dock-3')}
    >
      <ActiveView />
    </main>
  );
}
